import {
  isVisionImage,
  visionMaxBytes,
  visionMaxSide,
} from "../../shared/vision";

export async function prepareVisionImage(file: File): Promise<string> {
  if (file.size > 25 * 1024 * 1024)
    throw new Error("Selecciona una imagen de hasta 25 MB.");
  if (file.type && !file.type.startsWith("image/"))
    throw new Error("Selecciona un archivo de imagen.");

  const reference = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = reference;
    await image.decode();
    const scale = Math.min(
      1,
      visionMaxSide / Math.max(image.width, image.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.75, 0.55, 0.35]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.length <= (visionMaxBytes * 4) / 3 + 32 && isVisionImage(data))
        return data;
    }
    throw new Error("Image too large");
  } catch {
    throw new Error(
      "No se pudo adjuntar la imagen. Prueba con una foto JPG, PNG o WebP.",
    );
  } finally {
    URL.revokeObjectURL(reference);
  }
}
