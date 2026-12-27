import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  Square,
  Copy,
  RotateCcw,
  Pencil,
  Download,
  ChevronDown,
  Sparkles,
  Code2,
  ArrowUpRight,
  Ellipsis,
  ImagePlus,
  Image as ImageIcon,
  X,
} from "lucide-react";
import {
  allMessages,
  getMessageImage,
  includeMessageImages,
  messagePage,
  messagePageSize,
} from "../../services/messages";
import { save, change } from "../../services/data";
import { streamChat, getConversationSummary } from "../../services/chat";
import { download } from "../../lib/utils";
import { usesMobileKeyboard } from "../../lib/chat-input";
import { useData } from "../../hooks/useData";
import { Button } from "../../components/ui/button";
import { ModelInfo } from "../../components/ModelInfo";
import { defaultVisionModel, supportsVision } from "../../../shared/models";
import { visionPrompt } from "../../../shared/vision";
import { prepareVisionImage } from "../../lib/vision-image";
import type {
  Conversation,
  Message,
  Model,
  Preset,
  Profile,
} from "../../types";
function Markdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        pre: ({ children }) => (
          <div className="code-block">
            <button
              aria-label="Copiar código"
              onClick={(e) =>
                void navigator.clipboard.writeText(
                  e.currentTarget.nextElementSibling?.textContent || "",
                )
              }
            >
              Copiar
            </button>
            <pre>{children}</pre>
          </div>
        ),
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noreferrer noopener">
            {children}
          </a>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
function MessageImage({ messageId }: { messageId: string }) {
  const slot = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = slot.current;
    if (!element || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "180px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const image = useQuery({
    queryKey: ["message-image", messageId],
    queryFn: () => getMessageImage(messageId),
    enabled: visible,
    staleTime: Infinity,
  });
  return (
    <div className="message-image" ref={slot}>
      {image.data ? (
        <img src={image.data} alt="Imagen adjunta" />
      ) : image.isError ? (
        <button type="button" onClick={() => void image.refetch()}>
          Reintentar imagen
        </button>
      ) : (
        <ImageIcon size={20} aria-label="Cargando imagen adjunta" />
      )}
    </div>
  );
}
export function Chat({ userId }: { userId: string }) {
  const { id } = useParams(),
    navigate = useNavigate(),
    client = useQueryClient();
  const location = useLocation();
  const recoveryState = (location.state || {}) as {
    draftText?: string;
    chatNotice?: string;
    ownerId?: string;
    scrollTop?: number;
  };
  const initial = recoveryState.ownerId === userId ? recoveryState : {};
  const { data: conversations = [] } = useData<Conversation>(
    "conversations",
    "updated_at",
  );
  const { data: presets = [] } = useData<Preset>("presets");
  const { data: models = [] } = useData<Model>("models", "id");
  const { data: profiles = [] } = useData<Profile>("profiles");
  const current = conversations.find((c) => c.id === id),
    profile = profiles[0];
  const [model, setModel] = useState(""),
    [preset, setPreset] = useState(""),
    [text, setText] = useState(initial.draftText || ""),
    [draft, setDraft] = useState(""),
    [streamMessages, setStreamMessages] = useState<Message[] | null>(null),
    [pendingUser, setPendingUser] = useState<{
      text: string;
      image?: string;
    } | null>(null),
    [attachment, setAttachment] = useState<string>(),
    [preparingImage, setPreparingImage] = useState(false),
    [busy, setBusy] = useState(false),
    [savingModel, setSavingModel] = useState(false),
    [phase, setPhase] = useState("Pensando"),
    [notice, setNotice] = useState(initial.chatNotice || "");
  const mobileKeyboard = usesMobileKeyboard();
  const editor = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const optionsMenu = useRef<HTMLDetailsElement>(null);
  const newConversation = useRef<string>(null);
  const [aboveLatest, setAboveLatest] = useState(false);
  useEffect(() => {
    if (editor.current) {
      editor.current.style.height = "0px";
      editor.current.style.height = `${Math.min(180, Math.max(52, editor.current.scrollHeight))}px`;
    }
  }, [text]);
  const abort = useRef<AbortController | null>(null),
    scroll = useRef<HTMLDivElement>(null),
    positioned = useRef(false),
    mounted = useRef(true),
    previousHeight = useRef<number | null>(null);
  const selectedPreset =
    preset === "none"
      ? ""
      : preset ||
        current?.preset_id ||
        (!id ? profile?.default_preset_id : "") ||
        "";
  const query = useInfiniteQuery({
    queryKey: ["messages", id],
    enabled: !!id,
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => messagePage(id!, pageParam),
    getNextPageParam: (page) =>
      page.length === messagePageSize ? page.at(-1)!.seq : undefined,
  });
  const messages =
    streamMessages ?? (query.data?.pages.flat() || []).slice().reverse();
  const visionModels = models.filter((m) => supportsVision(m.id));
  const hasAttachment = Boolean(attachment || pendingUser?.image);
  const preferredVisionModel =
    visionModels.find((m) => m.id === defaultVisionModel)?.id ??
    visionModels[0]?.id;
  const conversationModel = messages.some((m) => m.has_image)
    ? models.find((m) => m.id === current?.model_id)?.id
    : undefined;
  const selectedModel =
    (hasAttachment
      ? supportsVision(model)
        ? model
        : preferredVisionModel
      : model || conversationModel) ||
    profile?.default_model ||
    models[0]?.id ||
    "";
  const canUseImage = supportsVision(selectedModel);
  const summaryQuery = useQuery({
    queryKey: ["conversation-summary", id],
    enabled: !!id,
    queryFn: () => getConversationSummary(id!),
  });
  useEffect(() => {
    // Recovery data is consumed once so a later reload cannot resurrect an
    // already-sent draft, and another signed-in user never sees it.
    if (location.state)
      navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
    };
  }, []);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    if (previousHeight.current !== null) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      previousHeight.current = null;
    } else if (!positioned.current && messages.length) {
      el.scrollTop = initial.scrollTop ?? el.scrollHeight;
      positioned.current = true;
    } else if (pendingUser) {
      // Position the new question once. Streaming never moves the viewport.
      const question = el.querySelector<HTMLElement>("[data-pending-question]");
      if (question) el.scrollTop = question.offsetTop - el.offsetTop;
    }
  }, [messages.length, pendingUser, initial.scrollTop]);
  useEffect(() => {
    const el = scroll.current;
    if (el)
      setAboveLatest(el.scrollHeight - el.scrollTop - el.clientHeight > 140);
  }, [messages.length, draft, busy]);
  async function send(
    action: "send" | "edit" | "regenerate" = "send",
    target?: Message,
    edited?: string,
  ) {
    if (
      busy ||
      savingModel ||
      preparingImage ||
      !profile ||
      !selectedModel ||
      abort.current
    )
      return;
    const image = action === "send" ? attachment : undefined;
    if ((image || target?.has_image) && !canUseImage) {
      setNotice("Elige un modelo con visión para usar esta imagen.");
      return;
    }
    const content = edited ?? (image && !text.trim() ? visionPrompt : text);
    if (action !== "regenerate" && (!content.trim() || content.length > 12000))
      return;
    setNotice("");
    setBusy(true);
    setDraft("");
    setPhase("Pensando");
    setPendingUser(action === "regenerate" ? null : { text: content, image });
    setStreamMessages(messages);
    const controller = new AbortController();
    abort.current = controller;
    let cid = id ?? newConversation.current,
      accepted = false,
      failureNotice = "";
    try {
      if (!cid) {
        const created = await save("conversations", {
          title: content.slice(0, 80) || "Nueva conversación",
          model_id: selectedModel,
          preset_id: selectedPreset || null,
        });
        cid = newConversation.current = created.id;
      }
      await streamChat(
        {
          conversation_id: cid,
          request_id: crypto.randomUUID(),
          content: action === "regenerate" ? "" : content,
          model_id: selectedModel,
          preset_id: selectedPreset || null,
          action,
          ...(target ? { target_id: target.id } : {}),
          ...(image ? { image } : {}),
        },
        controller.signal,
        (event) => {
          if (event.type === "accepted") {
            accepted = true;
            if (action === "send") {
              setText("");
              setAttachment(undefined);
            }
          }
          if (event.type === "delta") setDraft((v) => v + (event.text || ""));
          if (event.type === "status") setPhase(event.message || "Pensando");
        },
      );
      accepted = true;
      if (action === "send") {
        setText("");
        setAttachment(undefined);
      }
    } catch (error) {
      failureNotice = controller.signal.aborted
        ? "Generación detenida."
        : error instanceof Error
          ? error.message
          : "No se pudo generar la respuesta.";
      if (!accepted && action === "send")
        failureNotice += " Tu mensaje sigue en el editor.";
      setNotice(failureNotice);
    } finally {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["messages", cid] }),
        client.invalidateQueries({ queryKey: ["conversations"] }),
        client.invalidateQueries({ queryKey: ["usage-summary"] }),
        client.invalidateQueries({ queryKey: ["conversation-summary", cid] }),
      ]);
      const readingPosition = scroll.current?.scrollTop ?? 0;
      setPendingUser(null);
      setDraft("");
      setStreamMessages(null);
      if (!id && cid && mounted.current && (accepted || !image))
        navigate("/chat/" + cid, {
          state: {
            ownerId: userId,
            scrollTop: readingPosition,
            chatNotice: failureNotice,
            draftText: !accepted && action === "send" ? content : "",
          },
        });
      else {
        abort.current = null;
        setBusy(false);
      }
    }
  }
  async function selectModel(value: string) {
    if (!profile || savingModel) return;
    const previous = model;
    setModel(value);
    setSavingModel(true);
    try {
      await change("profiles", profile.id, { default_model: value });
      await client.invalidateQueries({ queryKey: ["profiles"] });
    } catch {
      setModel(previous);
      setNotice(
        "No se pudo guardar el modelo. Se conserva la selección anterior.",
      );
    } finally {
      setSavingModel(false);
    }
  }
  async function attach(file?: File) {
    if (!file || busy || preparingImage) return;
    setPreparingImage(true);
    setNotice("");
    try {
      setAttachment(await prepareVisionImage(file));
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo adjuntar la imagen.",
      );
    } finally {
      setPreparingImage(false);
    }
  }
  async function selectPreset(value: string) {
    setPreset(value || "none");
    if (current) {
      try {
        await change("conversations", current.id, {
          preset_id: value || null,
        });
        await client.invalidateQueries({ queryKey: ["conversations"] });
      } catch {
        setNotice("No se pudo aplicar el preset");
      }
    }
  }
  const presetValue = selectedPreset === "none" ? "" : selectedPreset;
  async function exportConversation(format: "json" | "md") {
    if (!id) return;
    try {
      const exported = await allMessages(id);
      download(
        `conversacion.${format}`,
        format === "json"
          ? {
              conversation: current,
              messages: await includeMessageImages(exported),
            }
          : `# ${current?.title || "Conversación"}

` +
              exported
                .map(
                  (
                    m,
                  ) => `## ${m.role === "user" ? "Tú" : "Forma"}${m.status === "partial" ? " (parcial)" : ""}

${m.content}`,
                )
                .join("\n\n"),
      );
    } catch {
      setNotice("No se pudo exportar la conversación completa. Reintenta.");
    }
  }
  return (
    <div className="chat-view">
      <header className="chat-header">
        <div className="row model-controls">
          <label className="sr-only" htmlFor="model">
            Modelo
          </label>
          <select
            id="model"
            value={selectedModel}
            disabled={busy || savingModel || preparingImage}
            onChange={(e) => void selectModel(e.target.value)}
          >
            {models.length ? (
              (
                [
                  [visionModels, "Con visión", false],
                  [
                    models.filter((m) => !supportsVision(m.id)),
                    "Texto",
                    hasAttachment,
                  ],
                ] as const
              ).map(
                ([group, label, disabled]) =>
                  group.length > 0 && (
                    <optgroup key={label} label={label} disabled={disabled}>
                      {group.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </optgroup>
                  ),
              )
            ) : (
              <option value="">Cargando modelos…</option>
            )}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </div>
        <div className="chat-header-actions">
          <Button asChild variant="ghost" className="toolbar-icon">
            <Link to="/images" aria-label="Crear imagen" title="Crear imagen">
              <ImagePlus size={19} />
            </Link>
          </Button>
          <details
            className="chat-options"
            ref={optionsMenu}
            onKeyDown={(event) => {
              if (event.key === "Escape" && optionsMenu.current?.open) {
                optionsMenu.current.open = false;
                optionsMenu.current.querySelector("summary")?.focus();
              }
            }}
          >
            <summary aria-label="Opciones del chat" title="Opciones del chat">
              <Ellipsis size={20} />
            </summary>
            <div className="chat-options-panel">
              <ModelInfo id={selectedModel} />
              {summaryQuery.data && (
                <details className="chat-summary muted small">
                  <summary>
                    Resumen de este chat · {summaryQuery.data.source_count}{" "}
                    mensajes
                  </summary>
                  <p>{summaryQuery.data.content}</p>
                </details>
              )}
              {id && (
                <div className="row">
                  <Button
                    variant="ghost"
                    aria-label="Exportar Markdown"
                    onClick={() => void exportConversation("md")}
                  >
                    <Download size={16} /> Markdown
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => void exportConversation("json")}
                  >
                    JSON
                  </Button>
                </div>
              )}
            </div>
          </details>
        </div>
      </header>
      <div
        className="chat-scroll"
        ref={scroll}
        onScroll={(event) => {
          const el = event.currentTarget;
          setAboveLatest(
            el.scrollHeight - el.scrollTop - el.clientHeight > 140,
          );
        }}
      >
        {!id && !busy ? (
          <div className="welcome">
            <h1>¿En qué puedo ayudarte?</h1>
            <div className="suggestions">
              {[
                {
                  icon: Sparkles,
                  title: "Explora una idea",
                  text: "Ayúdame a convertir una idea en un plan práctico.",
                },
                {
                  icon: Code2,
                  title: "Construye algo",
                  text: "Ayúdame a diseñar una pequeña aplicación. Hazme preguntas para empezar.",
                },
                {
                  icon: ImageIcon,
                  title: "Analiza una imagen",
                  text: "",
                },
              ].map((s) => (
                <button
                  key={s.title}
                  onClick={() =>
                    s.text ? setText(s.text) : fileInput.current?.click()
                  }
                  disabled={!s.text && !visionModels.length}
                >
                  <s.icon size={18} />
                  <span>{s.title}</span>
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="messages">
            {query.hasNextPage && (
              <Button
                variant="ghost"
                disabled={query.isFetchingNextPage}
                onClick={() => {
                  previousHeight.current = scroll.current?.scrollHeight ?? null;
                  void query.fetchNextPage();
                }}
              >
                {query.isFetchingNextPage
                  ? "Cargando…"
                  : "Cargar mensajes anteriores"}
              </Button>
            )}
            {query.isLoading && (
              <p className="muted">Recuperando conversación…</p>
            )}
            {messages.map((m) => (
              <article key={m.id} className={`message ${m.role}`}>
                <div className="message-body">
                  <strong className="sr-only">
                    {m.role === "user" ? "Tú" : "Forma"}
                  </strong>
                  {m.role === "user" ? (
                    <>
                      {m.has_image && <MessageImage messageId={m.id} />}
                      <div className="user-text">{m.content}</div>
                    </>
                  ) : (
                    <Markdown content={m.content} />
                  )}
                  {m.status !== "complete" && (
                    <span className="partial">
                      Respuesta{" "}
                      {m.status === "partial" ? "parcial" : "con error"}
                    </span>
                  )}
                  <div className="message-actions">
                    <button
                      aria-label="Copiar mensaje"
                      onClick={() =>
                        void navigator.clipboard.writeText(m.content)
                      }
                    >
                      <Copy size={14} />
                    </button>
                    {m.role === "user" && (
                      <button
                        disabled={busy || savingModel}
                        aria-label="Editar y reenviar"
                        onClick={() => {
                          const edited = prompt(
                            "Edita el mensaje. Se descartarán los turnos posteriores.",
                            m.content,
                          );
                          if (edited?.trim()) void send("edit", m, edited);
                        }}
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
            {pendingUser && (
              <article className="message user" data-pending-question>
                <div className="message-body">
                  <strong className="sr-only">Tú</strong>
                  {pendingUser.image && (
                    <img
                      className="pending-image"
                      src={pendingUser.image}
                      alt="Imagen adjunta"
                    />
                  )}
                  <div className="user-text">{pendingUser.text}</div>
                </div>
              </article>
            )}
            {busy && (
              <article className="message assistant">
                <div className="message-body">
                  <strong className="sr-only">Forma</strong>
                  {draft ? (
                    <>
                      <Markdown content={draft} />
                      {phase.startsWith("Actualizando resumen") && (
                        <p className="muted small" role="status">
                          {phase}
                        </p>
                      )}
                    </>
                  ) : (
                    <span className="thinking">
                      {phase}
                      <span>•••</span>
                    </span>
                  )}
                </div>
              </article>
            )}
            {!busy && messages.some((m) => m.role === "user") && (
              <Button
                variant="ghost"
                onClick={() =>
                  void send(
                    "regenerate",
                    [...messages].reverse().find((m) => m.role === "user"),
                  )
                }
              >
                <RotateCcw size={14} />
                Regenerar última respuesta
              </Button>
            )}
          </div>
        )}
      </div>
      {aboveLatest && (messages.length > 0 || busy) && (
        <button
          className="jump-latest"
          aria-label="Ir al último mensaje"
          onClick={() =>
            scroll.current?.scrollTo({
              top: scroll.current.scrollHeight,
              behavior: "smooth",
            })
          }
        >
          <ChevronDown size={18} />
        </button>
      )}
      <div className="composer-wrap">
        {(notice || query.error) && (
          <div className="notice" role="alert">
            {notice || query.error?.message}
            <Button
              variant="ghost"
              onClick={() => void client.invalidateQueries()}
            >
              Actualizar historial
            </Button>
          </div>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            aria-label="Seleccionar imagen"
            onChange={(event) => {
              void attach(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
          {attachment && (
            <div className="attachment-preview">
              <img src={attachment} alt="Vista previa de la imagen" />
              <Button
                type="button"
                variant="ghost"
                aria-label="Quitar imagen"
                disabled={busy}
                onClick={() => setAttachment(undefined)}
              >
                <X size={16} />
              </Button>
            </div>
          )}
          <textarea
            ref={editor}
            aria-label="Mensaje"
            enterKeyHint={mobileKeyboard ? "enter" : "send"}
            placeholder={
              attachment ? "Pregunta sobre la imagen…" : "Escribe un mensaje…"
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={12000}
            rows={2}
            disabled={busy || savingModel}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !mobileKeyboard &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="composer-footer">
            <div className="row">
              <Button
                type="button"
                variant="ghost"
                className="toolbar-icon"
                title="Adjuntar imagen"
                aria-label="Adjuntar imagen"
                disabled={
                  busy || savingModel || preparingImage || !visionModels.length
                }
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlus size={20} />
              </Button>
              <select
                aria-label="Preset activo"
                value={presetValue}
                disabled={busy || savingModel}
                onChange={(e) => void selectPreset(e.target.value)}
              >
                <option value="">Sin preset</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            {busy ? (
              <Button
                type="button"
                aria-label="Detener respuesta"
                onClick={() => abort.current?.abort()}
              >
                <Square size={15} />
              </Button>
            ) : (
              <Button
                aria-label="Enviar mensaje"
                disabled={
                  savingModel ||
                  preparingImage ||
                  !profile ||
                  (!text.trim() && !attachment) ||
                  (!!attachment && !canUseImage) ||
                  !selectedModel
                }
              >
                <ArrowUp size={19} />
              </Button>
            )}
          </div>
        </form>
        {preparingImage && (
          <p className="composer-status" role="status">
            Preparando imagen…
          </p>
        )}
        {attachment && !canUseImage && (
          <p className="composer-status">Elige un modelo con visión.</p>
        )}
        {text.length >= 11000 && (
          <p className="composer-status">
            {text.length.toLocaleString()} / 12 000
          </p>
        )}
      </div>
    </div>
  );
}
