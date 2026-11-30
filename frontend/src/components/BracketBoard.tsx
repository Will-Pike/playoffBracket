import { useEffect, useMemo, useState } from 'react';
import {
  CONFERENCES,
  GAMES,
  eliminatedTeams,
  parseTeamId,
  resolveBracket,
  teamId,
  teamLocale,
  winnersByRound,
  type Conference,
  type GameDef,
  type GameId,
  type Matchup,
  type Picks,
  type Round,
  type Season,
  type TeamId,
} from '@bracket/shared';
import { TeamLogo } from './TeamLogo';

interface Props {
  picks: Picks;
  teams: Season['teams'];
  /** Omit for a read-only bracket. Passing null clears the pick. */
  onPick?: (gameId: GameId, team: TeamId | null) => void;
  /** Actual results, used to mark picks right/wrong. */
  results?: Picks;
}

type Status = 'correct' | 'wrong' | 'pending' | null;
type Variant = 'full' | 'compact';

/** Shared by every game/slot on the board. */
interface Ctx {
  picks: Picks;
  teams: Season['teams'];
  matchups: Record<GameId, Matchup>;
  onPick?: Props['onPick'];
  statusOf: (t: TeamId, r: Round) => Status;
  variant: Variant;
}

const MOBILE_QUERY = '(max-width: 760px)';

const gamesFor = (conference: Conference | null, round: Round) =>
  GAMES.filter((g) => g.conference === conference && g.round === round);

export function BracketBoard({ picks, teams, onPick, results }: Props) {
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const { matchups } = useMemo(() => resolveBracket(picks), [picks]);
  const graded = useMemo(() => {
    if (!results || Object.keys(results).length === 0) return null;
    return { winners: winnersByRound(results), eliminated: eliminatedTeams(results) };
  }, [results]);

  const statusOf = (team: TeamId, round: Round): Status => {
    if (!graded) return null;
    if (graded.winners[round].has(team)) return 'correct';
    if (graded.eliminated.has(team)) return 'wrong';
    return 'pending';
  };

  const ctx: Ctx = { picks, teams, matchups, onPick, statusOf, variant: isMobile ? 'compact' : 'full' };
  return isMobile ? <MobileBoard ctx={ctx} /> : <DesktopBoard ctx={ctx} />;
}

// ---------------------------------------------------------------- desktop: full two-sided bracket

function DesktopBoard({ ctx }: { ctx: Ctx }) {
  return (
    <div className={`board ${ctx.onPick ? 'editable' : 'readonly'}`}>
      <div className="conf conf-afc">
        <div className="conf-label">AFC</div>
        <div className="conf-cols">
          <Column ctx={ctx} title="Wild Card" conference="AFC" round="WC" />
          <Column ctx={ctx} title="Divisional" conference="AFC" round="DIV" />
          <Column ctx={ctx} title="Championship" conference="AFC" round="CONF" />
        </div>
      </div>
      <div className="conf conf-sb">
        <div className="conf-label">&nbsp;</div>
        <div className="conf-cols">
          <Column ctx={ctx} title="Super Bowl" conference={null} round="SB" />
        </div>
      </div>
      <div className="conf conf-nfc">
        <div className="conf-label">NFC</div>
        <div className="conf-cols">
          <Column ctx={ctx} title="Championship" conference="NFC" round="CONF" />
          <Column ctx={ctx} title="Divisional" conference="NFC" round="DIV" />
          <Column ctx={ctx} title="Wild Card" conference="NFC" round="WC" />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- mobile: one conference at a time

/**
 * Phone layout: AFC/NFC tabs, each a traditional left-to-right bracket (mirrored for the NFC,
 * matching the desktop layout), with the Super Bowl pinned to the bottom of the screen.
 */
function MobileBoard({ ctx }: { ctx: Ctx }) {
  const [conf, setConf] = useState<Conference>('AFC');
  const rounds: Round[] = conf === 'AFC' ? ['WC', 'DIV', 'CONF'] : ['CONF', 'DIV', 'WC'];
  const titles: Record<Round, string> = { WC: 'Wild Card', DIV: 'Divisional', CONF: `${conf} Champ`, SB: 'Super Bowl' };
  const picked = (c: Conference) => GAMES.filter((g) => g.conference === c && ctx.picks[g.id]).length;
  const total = (c: Conference) => GAMES.filter((g) => g.conference === c).length;

  return (
    <div className={`mboard ${ctx.onPick ? 'editable' : 'readonly'}`}>
      <div className="tabs mtabs" role="tablist">
        {CONFERENCES.map((c) => (
          <button key={c} role="tab" aria-selected={conf === c} className={conf === c ? 'active' : ''} onClick={() => setConf(c)}>
            {c}
            <span className={`mtab-count ${picked(c) === total(c) ? 'done' : ''}`}>
              {picked(c) === total(c) ? '✓' : `${picked(c)}/${total(c)}`}
            </span>
          </button>
        ))}
      </div>

      <div className={`mcols mcols-${conf.toLowerCase()}`}>
        {rounds.map((r) => (
          <Column key={r} ctx={ctx} title={titles[r]} conference={conf} round={r} />
        ))}
      </div>

      <div className="msb">
        <div className="col-title">Super Bowl</div>
        <div className="msb-row">
          {gamesFor(null, 'SB').map((g) => (
            <Game key={g.id} ctx={ctx} game={g} />
          ))}
          <Champion ctx={ctx} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Column({ ctx, title, conference, round }: { ctx: Ctx; title: string; conference: Conference | null; round: Round }) {
  return (
    <div className={`col col-${round.toLowerCase()}`}>
      <div className="col-title">{title}</div>
      <div className="col-games">
        {round === 'WC' && conference && <Bye ctx={ctx} team={teamId(conference, 1)} />}
        {gamesFor(conference, round).map((g) => (
          <Game key={g.id} ctx={ctx} game={g} />
        ))}
        {round === 'SB' && <Champion ctx={ctx} />}
      </div>
    </div>
  );
}

function Game({ ctx, game }: { ctx: Ctx; game: GameDef }) {
  const matchup = ctx.matchups[game.id];
  const pick = ctx.picks[game.id];
  const waiting = !matchup.top || !matchup.bottom;
  return (
    <div className={`game ${pick ? 'has-pick' : ''}`}>
      {[matchup.top, matchup.bottom].map((team, i) => {
        const picked = !!team && pick === team;
        const status = picked ? ctx.statusOf(team, game.round) : null;
        return (
          <button
            key={i}
            type="button"
            className={`slot ${picked ? 'picked' : ''} ${pick && !picked ? 'loser' : ''} ${status ?? ''}`}
            disabled={!ctx.onPick || !team}
            onClick={() => team && ctx.onPick?.(game.id, picked ? null : team)}
            title={team ? (picked ? 'Click to clear this pick' : 'Pick to win') : undefined}
          >
            <TeamLabel team={team} teams={ctx.teams} variant={ctx.variant} />
            {status === 'correct' && <span className="mark">✓</span>}
            {status === 'wrong' && <span className="mark">✗</span>}
          </button>
        );
      })}
      {waiting && ctx.onPick && game.round === 'DIV' && (
        <div className="hint">{ctx.variant === 'compact' ? 'Finish wild card' : 'Pick all wild card games'}</div>
      )}
    </div>
  );
}

export function TeamLabel({
  team,
  teams,
  variant = 'full',
}: {
  team: TeamId | null | undefined;
  teams: Season['teams'];
  variant?: Variant;
}) {
  if (!team) return <span className={`team tbd ${variant}`}>TBD</span>;
  const info = teams[team];

  if (variant === 'compact') {
    return (
      <span className="team compact" title={info?.name ?? team}>
        <span className="logo-wrap">
          <TeamLogo abbr={info?.abbr} size={26} />
          <span className="seed-badge">{parseTeamId(team).seed}</span>
        </span>
        <span className="locale">{teamLocale(info) || team}</span>
      </span>
    );
  }
  return (
    <span className="team">
      <span className="seed">{parseTeamId(team).seed}</span>
      <TeamLogo abbr={info?.abbr} size={22} />
      <span className="name">{info?.name ?? team}</span>
      <span className="abbr">{info?.abbr || team}</span>
    </span>
  );
}

function Bye({ ctx, team }: { ctx: Ctx; team: TeamId }) {
  return (
    <div className="game bye">
      <div className="slot">
        <TeamLabel team={team} teams={ctx.teams} variant={ctx.variant} />
      </div>
      <div className="bye-label">{ctx.variant === 'compact' ? 'Bye' : 'First-round bye'}</div>
    </div>
  );
}

function Champion({ ctx }: { ctx: Ctx }) {
  const team = ctx.picks.SB;
  const status = team ? ctx.statusOf(team, 'SB') : null;
  const info = team ? ctx.teams[team] : undefined;
  const compact = ctx.variant === 'compact';
  return (
    <div className={`champion ${team ? 'set' : ''} ${status ?? ''}`}>
      {team ? <TeamLogo abbr={info?.abbr} size={compact ? 30 : 44} /> : <div className="trophy">🏆</div>}
      <div className="champion-name">
        {team ? (compact ? teamLocale(info) || team : (info?.name ?? team)) : compact ? 'Champion' : 'Pick a champion'}
      </div>
    </div>
  );
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}
