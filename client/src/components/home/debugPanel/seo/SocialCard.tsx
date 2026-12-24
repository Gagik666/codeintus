import type { ReactNode } from "react";
import { card, field, platforms, type Platform, type Row } from "./social";
import css from "./SocialCard.module.css";

interface Props {
  platform: Platform;
  rows: Row[];
  url: string;
  src?: string;
  placeholder: ReactNode;
  onError: () => void;
  compact?: boolean;
}

export function SocialCard({ platform, rows, url, src, placeholder, onError, compact }: Props) {
  const preview = card(rows, platform);
  const layout = platforms[platform];
  let domain = "";
  try {
    domain = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    /* Missing page URL */
  }
  const site = preview.site || domain;
  const title = <strong>{preview.title || domain || "Untitled page"}</strong>;
  const chars = Array.from(preview.description);
  const description = chars.length > 0 && (
    <span style={{ WebkitLineClamp: layout.lines }}>
      {chars.slice(0, layout.chars).join("")}
      {chars.length > layout.chars ? "…" : ""}
    </span>
  );
  const small = compact || (platform === "X" && preview.ratio === 1);
  const media = preview.image && (
    <div className={css.media} style={{ aspectRatio: small ? 1 : layout.ratio }}>
      {src ? (
        <img
          src={src}
          alt={field(rows, ...(platform === "X" ? ["twitter:image:alt"] : []), "og:image:alt")}
          onError={onError}
        />
      ) : (
        placeholder
      )}
    </div>
  );
  let content: ReactNode;
  switch (platform) {
    case "Telegram":
      content = (
        <>
          {small && media}
          <small>{site}</small>
          {title}
          {description}
          {!small && media}
        </>
      );
      break;
    case "WhatsApp":
      content = (
        <>
          {media}
          <div>
            {title}
            {description}
            <small>↗ {domain}</small>
          </div>
        </>
      );
      break;
    case "Facebook":
      content = (
        <>
          {media}
          <div>
            <small>{domain}</small>
            {title}
            {description}
          </div>
        </>
      );
      break;
    case "LinkedIn":
      content = (
        <>
          {media}
          <div>
            {title}
            <small>{domain}</small>
          </div>
        </>
      );
      break;
    case "Discord":
      content = (
        <>
          <small>{site}</small>
          {title}
          {description}
          {media}
        </>
      );
      break;
    case "X":
      content =
        small || !media ? (
          <>
            {media}
            <div>
              <small>{domain}</small>
              {title}
              {description}
            </div>
          </>
        ) : (
          <>
            <div className={css.overlay}>
              {media}
              {title}
            </div>
            <small>From {domain}</small>
          </>
        );
  }
  return (
    <article className={css.card} data-platform={platform} data-small={small}>
      {content}
    </article>
  );
}
