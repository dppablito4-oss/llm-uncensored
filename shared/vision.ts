export const visionMaxBytes = 900 * 1024;
export const visionMaxSide = 1536;
export const visionTokenReserve = 2048;
export const visionPrompt = "Describe esta imagen.";

export function isVisionImage(value: string): boolean {
  if (value.length > (visionMaxBytes * 4) / 3 + 32) return false;
  const match =
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) return false;
  const [mime, encoded] = match.slice(1);
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  if ((encoded.length * 3) / 4 - padding > visionMaxBytes) return false;
  const header = atob(encoded.slice(0, 16));
  switch (mime) {
    case "jpeg":
      return header.startsWith("\xff\xd8\xff");
    case "png":
      return header.startsWith("\x89PNG\r\n\x1a\n");
    case "webp":
      return header.startsWith("RIFF") && header.slice(8, 12) === "WEBP";
    default:
      return false;
  }
}
