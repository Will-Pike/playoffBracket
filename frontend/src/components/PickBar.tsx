import { GAMES, ROUND_NAMES, ROUNDS, type GameStatus, type Round } from '@bracket/shared';

/** Box widths in grid units: 6×1 + 4×2 + 2×3 + 1×5 = 25 units across. */
const WIDTH: Record<Round, number> = { WC: 1, DIV: 2, CONF: 3, SB: 5 };

/** Games grouped by round (AFC then NFC within each), remembering their index in GAMES. */
const ORDER = ROUNDS.flatMap((r) => GAMES.map((g, i) => ({ g, i })).filter(({ g }) => g.round === r));

const LABEL: Record<GameStatus, string> = {
  correct: 'correct',
  wrong: 'wrong',
  pending: 'not decided yet',
  none: 'no pick',
};

/** Pixel-style progress bar: one box per pick, filled green/red as results come in. */
export function PickBar({ statuses }: { statuses: GameStatus[] }) {
  const correct = statuses.filter((s) => s === 'correct').length;
  const wrong = statuses.filter((s) => s === 'wrong').length;
  return (
    <div className="pickbar" role="img" aria-label={`${correct} picks correct, ${wrong} wrong`}>
      {ORDER.map(({ g, i }) => {
        const status = statuses[i] ?? 'none';
        return (
          <span
            key={g.id}
            className={`pb pb-${status}`}
            style={{ gridColumn: `span ${WIDTH[g.round]}` }}
            title={`${ROUND_NAMES[g.round]}${g.conference ? ` (${g.conference})` : ''}: ${LABEL[status]}`}
          />
        );
      })}
    </div>
  );
}
