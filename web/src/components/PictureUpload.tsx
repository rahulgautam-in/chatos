import { Camera, Loader2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { squareImage } from "../lib/images";
import { useToast } from "./ui";

// Wraps an avatar: click to choose a picture. `onPick` gets a small square data URL to save.
export function PictureUpload({ children, label, fit, onPick }: { children: ReactNode; label: string; fit?: "cover" | "contain"; onPick: (image: string) => Promise<void> | void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <span className="relative inline-block shrink-0">
      <button type="button" onClick={() => input.current?.click()} disabled={busy} aria-label={label} title={label} className="group block rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
        {children}
        <span className="absolute -bottom-0.5 -right-0.5 grid size-6 place-items-center rounded-full border border-line-2 bg-panel text-fg shadow transition group-hover:bg-panel-3">{busy ? <Loader2 className="size-3 animate-spin" /> : <Camera className="size-3" />}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          try {
            await onPick(await squareImage(file, fit));
          } catch (err) {
            toast((err as Error).message, "error");
          } finally {
            setBusy(false);
          }
        }}
      />
    </span>
  );
}
