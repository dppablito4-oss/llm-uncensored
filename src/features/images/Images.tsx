import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ImagePlus, Download, RefreshCw, Trash2 } from "lucide-react";
import {
  imageModels,
  imageModel,
  imagePriceLabel,
} from "../../../shared/images";
import {
  generateImage,
  listImages,
  downloadImage,
  deleteImage,
  imagePageSize,
  type ImageGeneration,
} from "../../services/images";
import { Button } from "../../components/ui/button";

export function Images() {
  const [model, setModel] = useState(imageModels[0].id);
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState(imageModels[0].resolutions[0]);
  const [aspect, setAspect] = useState("1:1");
  const [steps, setSteps] = useState(12);
  const [cfg, setCfg] = useState(7.5);
  const [seed, setSeed] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const selected = imageModel(model)!;
  const diffusion = selected.mode === "diffusion";
  const [deleting, setDeleting] = useState<string | null>(null);
  const gallery = useInfiniteQuery({
    queryKey: ["image-generations"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listImages(pageParam),
    getNextPageParam: (last, pages) =>
      last.length === imagePageSize ? pages.length : undefined,
    refetchInterval: (query) =>
      query.state.data?.pages
        .flat()
        .some(
          (row) =>
            row.status === "running" &&
            Date.now() - Date.parse(row.created_at) < 180000,
        )
        ? 5000
        : 300000,
  });
  const images = gallery.data?.pages.flat() || [];
  async function erase(row: ImageGeneration) {
    if (
      !confirm(
        "¿Eliminar el archivo y la descripción? El registro de consumo se conserva y la cuota usada no se devuelve.",
      )
    )
      return;
    setDeleting(row.id);
    try {
      await deleteImage(row.id);
      setNotice("Imagen eliminada");
      await gallery.refetch();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo eliminar la imagen",
      );
    } finally {
      setDeleting(null);
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !prompt.trim()) return;
    setBusy(true);
    setNotice("");
    try {
      await generateImage({
        model_id: model,
        prompt: prompt.trim(),
        size,
        steps: diffusion ? steps : null,
        cfg_scale: diffusion ? cfg : null,
        seed: diffusion && seed !== "" ? Number(seed) : null,
        ...(selected.aspect_ratios ? { aspect_ratio: aspect } : {}),
      });
      setNotice("Imagen guardada.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo generar. Actualiza la galería antes de reintentar.",
      );
    } finally {
      setBusy(false);
      await gallery.refetch();
    }
  }
  async function download(row: ImageGeneration) {
    try {
      await downloadImage(row);
    } catch {
      setNotice("No se pudo descargar. Actualiza la galería y reintenta.");
    }
  }
  return (
    <section className="page image-page">
      <h1>Crear imagen</h1>
      <form
        className="settings-card image-form"
        onSubmit={(event) => void submit(event)}
      >
        <div className="form-grid">
          <label className="wide">
            Descripción de la imagen
            <textarea
              rows={4}
              required
              maxLength={selected.max_prompt_characters}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Describe lo que quieres crear…"
            />
          </label>

          <label>
            Modelo
            <select
              value={model}
              disabled={busy}
              onChange={(event) => {
                const next = imageModel(event.target.value)!;
                setModel(next.id);
                setSize(next.resolutions[0]);
                setAspect("1:1");
              }}
            >
              {imageModels.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.style}
                </option>
              ))}
            </select>
          </label>
          {selected.resolutions.length > 1 && (
            <label>
              Resolución
              <select
                value={size}
                disabled={busy}
                onChange={(event) => setSize(event.target.value)}
              >
                {selected.resolutions.map((value) => (
                  <option key={value} value={value}>
                    {value.replace(/[x*]/g, " × ").toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
          )}
          {selected.aspect_ratios && (
            <label>
              Proporción
              <select
                value={aspect}
                disabled={busy}
                onChange={(event) => setAspect(event.target.value)}
              >
                {selected.aspect_ratios.map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {ratio}
                  </option>
                ))}
              </select>
            </label>
          )}
          {diffusion && (
            <>
              <label>
                Pasos
                <input
                  type="number"
                  required
                  min={1}
                  max={50}
                  value={steps}
                  onChange={(event) => setSteps(Number(event.target.value))}
                />
              </label>
              <label>
                CFG
                <input
                  type="number"
                  required
                  min={0}
                  max={20}
                  step={0.5}
                  value={cfg}
                  onChange={(event) => setCfg(Number(event.target.value))}
                />
              </label>
              <label>
                Semilla (opcional)
                <input
                  type="number"
                  min={0}
                  max={2147483647}
                  value={seed}
                  onChange={(event) => setSeed(event.target.value)}
                  placeholder="Aleatoria"
                />
              </label>
            </>
          )}
        </div>
        <div className="row image-submit">
          <small className="muted">{imagePriceLabel(model, size)}</small>
          <Button disabled={busy || !prompt.trim()}>
            <ImagePlus size={16} />
            {busy ? "Generando…" : "Generar imagen"}
          </Button>
        </div>
      </form>
      {(notice || gallery.error) && (
        <p className="image-status" role="status">
          {notice || gallery.error?.message}
        </p>
      )}
      <div className="page-heading">
        <h2>Galería</h2>
        <Button variant="outline" onClick={() => void gallery.refetch()}>
          <RefreshCw size={15} />
          Actualizar
        </Button>
      </div>
      {gallery.isPending && <p className="muted">Cargando galería…</p>}
      {!gallery.isPending && !images.length && (
        <p className="muted">Aún no hay imágenes.</p>
      )}
      <div className="image-gallery">
        {images.map((row) => (
          <article key={row.id} className="image-result">
            {row.url ? (
              <img src={row.url} alt={row.prompt} loading="lazy" />
            ) : (
              <div className="image-placeholder">
                {row.status === "running"
                  ? gallery.dataUpdatedAt - Date.parse(row.created_at) >= 180000
                    ? "La generación no se confirmó. Actualiza o elimina este intento."
                    : "Generando… Actualiza en unos segundos."
                  : row.status === "error"
                    ? "No se completó la imagen"
                    : "Vista previa no disponible. Actualiza la galería."}
              </div>
            )}
            <div className="image-result-info">
              <strong>{imageModel(row.model_id)?.name || row.model_id}</strong>
              <p>{row.prompt}</p>
              <small className="muted">
                {imageModel(row.model_id)?.mode === "aspect" ? (
                  <>
                    {row.size.toUpperCase()} · {row.aspect_ratio || "1:1"}
                  </>
                ) : row.steps !== null ? (
                  <>
                    {row.size} · {row.steps} pasos · CFG {row.cfg_scale} ·{" "}
                    {row.seed === null
                      ? "Semilla aleatoria"
                      : `Semilla ${row.seed}`}
                  </>
                ) : row.size !== "auto" ? (
                  row.size.replace("*", " × ")
                ) : null}
              </small>
              <div className="row">
                {row.cost_usd !== null && (
                  <small>USD {Number(row.cost_usd).toFixed(4)}</small>
                )}
                {row.status === "complete" && row.object_path && (
                  <Button variant="ghost" onClick={() => void download(row)}>
                    <Download size={14} />
                    Descargar
                  </Button>
                )}
                {(row.status !== "running" ||
                  gallery.dataUpdatedAt - Date.parse(row.created_at) >=
                    180000) && (
                  <Button
                    variant="ghost"
                    disabled={deleting !== null}
                    aria-label="Eliminar imagen"
                    onClick={() => void erase(row)}
                  >
                    <Trash2 size={14} />
                    {deleting === row.id ? "Eliminando…" : "Eliminar"}
                  </Button>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
      {gallery.hasNextPage && (
        <Button
          variant="outline"
          disabled={gallery.isFetchingNextPage}
          onClick={() => void gallery.fetchNextPage()}
        >
          {gallery.isFetchingNextPage
            ? "Cargando…"
            : "Cargar imágenes anteriores"}
        </Button>
      )}
    </section>
  );
}
