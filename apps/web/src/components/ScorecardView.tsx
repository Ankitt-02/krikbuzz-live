import type { InningsScoreboard } from '@krikbuzz/shared';

interface ScorecardViewProps {
  innings: InningsScoreboard[];
}

export function ScorecardView({ innings }: ScorecardViewProps) {
  if (innings.length === 0) {
    return (
      <div className="rounded-lg border border-pitch-800 bg-pitch-900/60 p-8 text-center text-sm text-zinc-400">
        Scorecard will appear once the first ball is bowled.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {innings.map((inn) => (
        <div
          key={inn.inningsNumber}
          className="overflow-hidden rounded-lg border border-pitch-800 bg-pitch-900/40"
        >
          <div className="flex items-center justify-between border-b border-pitch-800 bg-pitch-900 px-3.5 py-2.5">
            <div>
              <h3 className="text-sm font-bold text-white">{inn.battingTeam}</h3>
              <p className="text-[11px] text-zinc-400">
                Innings {inn.inningsNumber} · Extras {inn.extras}
              </p>
            </div>
            <div className="text-right tabular-nums">
              <span className="text-base font-extrabold text-turf-400">
                {inn.totalRuns}/{inn.wickets}
              </span>
              <span className="ml-1.5 text-xs text-zinc-400">({inn.overs})</span>
            </div>
          </div>

          {/* Batting Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-pitch-800/80 text-[11px] uppercase tracking-wider text-zinc-500">
                  <th className="px-3.5 py-2 font-medium">Batter</th>
                  <th className="px-2 py-2 text-right font-medium">R</th>
                  <th className="px-2 py-2 text-right font-medium">B</th>
                  <th className="px-2 py-2 text-right font-medium">4s</th>
                  <th className="px-2 py-2 text-right font-medium">6s</th>
                  <th className="px-3.5 py-2 text-right font-medium">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pitch-800/60">
                {inn.batters.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3.5 py-4 text-center text-zinc-500">
                      No batting data yet
                    </td>
                  </tr>
                ) : (
                  inn.batters.map((b) => (
                    <tr key={b.name} className="hover:bg-pitch-850/60">
                      <td className="px-3.5 py-2">
                        <div className="font-medium text-zinc-100">
                          {b.name}
                          {!b.isOut && <span className="ml-1 text-turf-400">*</span>}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {b.isOut ? (b.dismissal ?? 'out') : 'not out'}
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right font-bold text-white">{b.runs}</td>
                      <td className="px-2 py-2 text-right text-zinc-300">{b.balls}</td>
                      <td className="px-2 py-2 text-right text-zinc-400">{b.fours}</td>
                      <td className="px-2 py-2 text-right text-zinc-400">{b.sixes}</td>
                      <td className="px-3.5 py-2 text-right text-zinc-300">{b.strikeRate.toFixed(1)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Bowling Table */}
          <div className="overflow-x-auto border-t border-pitch-800">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-pitch-800/80 bg-pitch-900/50 text-[11px] uppercase tracking-wider text-zinc-500">
                  <th className="px-3.5 py-2 font-medium">Bowler</th>
                  <th className="px-2 py-2 text-right font-medium">O</th>
                  <th className="px-2 py-2 text-right font-medium">R</th>
                  <th className="px-2 py-2 text-right font-medium">W</th>
                  <th className="px-2 py-2 text-right font-medium">WD</th>
                  <th className="px-3.5 py-2 text-right font-medium">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pitch-800/60">
                {inn.bowlers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3.5 py-4 text-center text-zinc-500">
                      No bowling data yet
                    </td>
                  </tr>
                ) : (
                  inn.bowlers.map((bw) => (
                    <tr key={bw.name} className="hover:bg-pitch-850/60">
                      <td className="px-3.5 py-2 font-medium text-zinc-100">{bw.name}</td>
                      <td className="px-2 py-2 text-right text-zinc-300">{bw.overs}</td>
                      <td className="px-2 py-2 text-right text-zinc-300">{bw.runsConceded}</td>
                      <td className="px-2 py-2 text-right font-bold text-turf-400">{bw.wickets}</td>
                      <td className="px-2 py-2 text-right text-zinc-400">{bw.wides}</td>
                      <td className="px-3.5 py-2 text-right text-zinc-300">{bw.economy.toFixed(1)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
