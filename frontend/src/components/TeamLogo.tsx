import { useState } from 'react';

/**
 * Team logos live in frontend/public/logos/, named by team abbreviation: KC.png, BUF.svg, SF.webp…
 * We try each extension in turn and remember which one worked so later renders don't re-probe.
 * If none exists, a small abbreviation badge is shown instead.
 */
const EXTENSIONS = ['png', 'svg', 'webp'] as const;
const resolved = new Map<string, number>(); // abbr -> index into EXTENSIONS (EXTENSIONS.length = none found)

type LogoProps = { abbr: string | undefined; size?: number };

/** Keyed by abbr so a slot that switches teams starts probing from scratch. */
export function TeamLogo(props: LogoProps) {
  return <Logo key={props.abbr ?? ''} {...props} />;
}

function Logo({ abbr, size = 24 }: LogoProps) {
  const [attempt, setAttempt] = useState(() => (abbr ? (resolved.get(abbr) ?? 0) : EXTENSIONS.length));
  const style = { width: size, height: size };

  if (!abbr || attempt >= EXTENSIONS.length) {
    return (
      <span className="logo logo-fallback" style={{ ...style, fontSize: Math.max(8, size * 0.36) }} aria-hidden>
        {abbr ?? '?'}
      </span>
    );
  }
  return (
    <img
      className="logo"
      style={style}
      src={`/logos/${abbr}.${EXTENSIONS[attempt]}`}
      alt=""
      loading="lazy"
      onLoad={() => resolved.set(abbr, attempt)}
      onError={() => {
        resolved.set(abbr, attempt + 1);
        setAttempt(attempt + 1);
      }}
    />
  );
}
