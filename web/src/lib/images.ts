// Uploaded pictures (brand logos, team photos): crop and shrink in the browser, then send a small file.
export const imageUrl = (id: string | null | undefined) => (id ? `/api/images/${id}` : null);

const LIMIT = 390_000; // data URL characters; the server accepts 300 KB of image

// "cover" fills the square (photos); "contain" fits the whole picture inside it (logos).
export async function squareImage(file: File, fit: "cover" | "contain" = "cover"): Promise<string> {
  if (!/^image\/(png|jpe?g|webp|gif|avif|svg\+xml)$/.test(file.type)) throw new Error("Choose a PNG, JPG or WebP image");
  if (file.size > 15_000_000) throw new Error("That image is over 15 MB");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error("That image couldn't be opened");
    });
    const w = img.naturalWidth || 512, h = img.naturalHeight || 512;
    for (const size of [384, 256, 160]) {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const g = c.getContext("2d")!;
      g.imageSmoothingQuality = "high";
      const k = fit === "cover" ? Math.max(size / w, size / h) : Math.min(size / w, size / h);
      g.drawImage(img, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k);
      const out = c.toDataURL("image/webp", 0.9); // browsers without WebP export give a PNG here
      if (out.length < LIMIT) return out;
    }
    throw new Error("That image is too detailed. Try a simpler one.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
