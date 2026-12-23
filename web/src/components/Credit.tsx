import { ABOUT } from "@shared/about";
import { cx } from "./ui";

// "Built by Rahul Gautam", shown on the sign-in page, in the sidebar and in Settings.
export function Credit({ version = true, className }: { version?: boolean; className?: string }) {
  return (
    <div className={cx("text-xs text-faint", className)}>
      {version && (
        <>
          <a href={ABOUT.repo} target="_blank" rel="noreferrer" className="hover:text-fg">
            {ABOUT.name} v{ABOUT.version}
          </a>
          {" · "}
        </>
      )}
      Built by{" "}
      <a href={ABOUT.authorUrl} target="_blank" rel="noreferrer" className="font-medium text-muted hover:text-fg">
        {ABOUT.author}
      </a>
    </div>
  );
}
