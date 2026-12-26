import { useState } from 'react';
import { CheckCircle2, Lock, Target } from 'lucide-react';
import {
  formatOverRange,
  getPredictionOutcomeLabel,
  PREDICTION_BUCKETS,
  type MatchScoreboard,
  type PredictionBucket,
  type PredictionRecord,
  type PublicUser,
} from '@krikbuzz/shared';
import { api, ApiError } from '../services/api';

interface PredictionPanelProps {
  matchId: string;
  scoreboard: MatchScoreboard;
  predictions: PredictionRecord[];
  user: PublicUser | null;
  token: string | null;
  onOpenAuth: () => void;
  onSubmitted: () => void;
}

export function PredictionPanel({
  matchId,
  scoreboard,
  predictions,
  user,
  token,
  onOpenAuth,
  onSubmitted,
}: PredictionPanelProps) {
  // Never preselect a bucket while signed out
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const inningsNum = scoreboard.match.current_innings;
  const openOver = scoreboard.nextOpenOver;
  const currentInnings = scoreboard.activeInnings;
  const inProgressOver =
    scoreboard.currentOverStarted && currentInnings
      ? Math.floor(currentInnings.legalBalls / 6) + 1
      : null;

  const currentCyclePredictions = predictions.filter(
    (p) => p.cycle_number === scoreboard.match.cycle_number
  );
  const existingForOpenOver = openOver
    ? currentCyclePredictions.find(
        (p) => p.innings === inningsNum && p.over_number === openOver
      )
    : undefined;

  const isSignedOut = !user || !token;
  const isClosed =
    openOver === null ||
    scoreboard.match.status === 'completed' ||
    scoreboard.match.status === 'innings_break';

  const handleSubmit = async () => {
    if (isSignedOut) {
      onOpenAuth();
      return;
    }
    if (openOver === null || !selectedBucket) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      await api.submitPrediction(
        matchId,
        { innings: inningsNum, over: openOver, bucket: selectedBucket },
        token
      );
      setFeedback({
        type: 'ok',
        text: `Locked ${selectedBucket} runs for Over ${openOver} (${formatOverRange(openOver)}).`,
      });
      setSelectedBucket(null);
      onSubmitted();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Could not submit prediction. Please try again.';
      setFeedback({ type: 'err', text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3 lg:space-y-0">
      <section aria-label="Predict next over" className="border-y border-white/10 bg-pitch-900/40 px-3 py-2.5 lg:border-t-0 lg:py-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-turf-400">
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Next Over</span>
            </div>
            {!isClosed && openOver !== null ? (
              <h2 className="mt-0.5 text-sm font-bold text-white tabular-nums">
                Over {openOver}{' '}
                <span className="font-mono text-xs font-normal text-zinc-400">
                  · {formatOverRange(openOver)}
                </span>
              </h2>
            ) : (
              <h2 className="mt-0.5 text-sm font-bold text-zinc-300">
                {scoreboard.match.status === 'innings_break'
                  ? 'Waiting for Innings 2'
                  : 'Predictions closed'}
              </h2>
            )}
          </div>
          <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-300">
            Inns {inningsNum}
          </span>
        </div>

        {/* Explicit locked status for the currently running over */}
        {inProgressOver !== null && scoreboard.match.status === 'live' && (
          <div className="mt-2 flex items-center gap-1.5 border-l-2 border-l-amber-400/80 bg-amber-500/[0.05] px-2 py-1 text-[11px] text-amber-200 lg:mt-1.5 lg:py-0.5">
            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Over {inProgressOver} is currently in progress · LOCKED</span>
          </div>
        )}

        <p className="mt-2 text-[11px] text-zinc-400 lg:mt-1.5">
          Exact: <strong className="text-turf-400">10 pts</strong> · Adjacent:{' '}
          <strong className="text-amber-300">3 pts</strong> · Miss: <strong className="text-zinc-300">0 pts</strong>
        </p>

        {existingForOpenOver ? (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 border-l-2 border-l-turf-400 bg-turf-900/25 px-2.5 py-2 text-xs text-turf-300 lg:mt-2 lg:py-1.5"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Submitted for Over {existingForOpenOver.over_number}:{' '}
              <strong className="font-mono text-white">{existingForOpenOver.bucket} runs</strong>
            </span>
          </div>
        ) : (
          <>
            <div
              className="mt-3 grid grid-cols-3 gap-2 lg:mt-2 lg:gap-1.5"
              role="radiogroup"
              aria-label="Run prediction bucket"
            >
              {PREDICTION_BUCKETS.map((bucket) => {
                const active = !isSignedOut && selectedBucket === bucket;
                const disabled = isSignedOut || isClosed || submitting;
                return (
                  <button
                    key={bucket}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-disabled={disabled}
                    disabled={disabled}
                    onClick={() => setSelectedBucket(bucket)}
                    className={`rounded border px-2 py-2 font-mono text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed lg:py-1.5 ${
                      active
                        ? 'border-turf-400 bg-turf-600/20 text-white'
                        : isSignedOut || isClosed
                          ? 'border-white/10 bg-pitch-950/60 text-zinc-500'
                          : 'border-white/15 bg-pitch-950 text-zinc-200 hover:border-turf-700 hover:bg-pitch-850'
                    }`}
                  >
                    <span>{bucket.replace('-', '–')}</span>
                    <span className="mt-0.5 block font-sans text-[10px] font-normal text-zinc-400">
                      runs
                    </span>
                  </button>
                );
              })}
            </div>

            {isSignedOut ? (
              <div className="mt-3 flex flex-col gap-2 lg:mt-2 lg:gap-1.5">
                <p className="text-[11px] text-zinc-400">
                  Authentication is required to lock predictions and earn points.
                </p>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="w-full rounded bg-turf-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 lg:py-1.5"
                >
                  Sign in to predict
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={isClosed || submitting || !selectedBucket}
                className="mt-3 w-full rounded bg-turf-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed disabled:bg-pitch-800 disabled:text-zinc-500 lg:mt-2 lg:py-1.5"
              >
                {submitting
                  ? 'Locking prediction…'
                  : isClosed
                    ? 'Predictions closed for this over'
                    : !selectedBucket
                      ? 'Select a run bucket'
                      : `Lock ${selectedBucket.replace('-', '–')} runs · Over ${openOver}`}
              </button>
            )}
          </>
        )}

        {feedback && (
          <p
            role="status"
            aria-live="polite"
            className={`mt-2 text-xs ${feedback.type === 'ok' ? 'text-turf-400' : 'text-red-400'}`}
          >
            {feedback.text}
          </p>
        )}
      </section>

      {/* Prediction History */}
      {user && (
        <section aria-label="Your prediction history" className="border-b border-white/10 pb-1.5 pt-1.5">
          <h3 className="mb-1 px-3 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Your Predictions
          </h3>
          {predictions.length === 0 ? (
            <p className="px-3 py-2 text-xs text-zinc-500">
              No predictions submitted yet. Pick a bucket for the next over above.
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.06] text-xs tabular-nums lg:max-h-[76px] lg:overflow-y-auto">
              {predictions.slice(0, 8).map((pred) => {
                const isLocked =
                  pred.status === 'pending' &&
                  (pred.cycle_number < scoreboard.match.cycle_number ||
                    pred.innings < inningsNum ||
                    (openOver !== null && pred.over_number < openOver));
                const outcomeLabel = pred.result
                  ? getPredictionOutcomeLabel(pred.result.points)
                  : null;

                return (
                  <li
                    key={pred.id}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-zinc-200">
                        I{pred.innings} · Ov {pred.over_number}
                      </span>
                      <span className="ml-2 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                        {pred.bucket.replace('-', '–')}
                      </span>
                    </div>

                    {pred.result && outcomeLabel ? (
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-[10px] text-zinc-400">
                          {outcomeLabel} ({pred.result.actual_runs}r)
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            pred.result.points === 10
                              ? 'bg-turf-900/70 text-turf-300'
                              : pred.result.points === 3
                                ? 'bg-amber-950/70 text-amber-300'
                                : 'bg-white/[0.06] text-zinc-400'
                          }`}
                        >
                          +{pred.result.points}
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-zinc-400">
                        {isLocked && <Lock className="h-3 w-3 text-amber-300" aria-hidden="true" />}
                        {isLocked ? 'Locked' : 'Pending'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
