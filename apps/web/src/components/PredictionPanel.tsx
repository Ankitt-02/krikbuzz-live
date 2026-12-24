import { useState } from 'react';
import { CheckCircle2, Lock, Target } from 'lucide-react';
import {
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
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const inningsNum = scoreboard.match.current_innings;
  const openOver = scoreboard.nextOpenOver;
  const currentCyclePredictions = predictions.filter(
    (p) => p.cycle_number === scoreboard.match.cycle_number
  );
  const existingForOpenOver = openOver
    ? currentCyclePredictions.find(
        (p) => p.innings === inningsNum && p.over_number === openOver
      )
    : undefined;

  const isClosed = openOver === null || scoreboard.match.status === 'completed';

  const handleSubmit = async () => {
    if (!token || !user) {
      onOpenAuth();
      return;
    }
    if (openOver === null) return;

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
        text: `Locked in "${selectedBucket}" for Innings ${inningsNum}, Over ${openOver}.`,
      });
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
    <div className="space-y-4">
      <div className="rounded-lg border border-pitch-800 bg-pitch-900/50 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-turf-400" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">Predict Next Over</h2>
          </div>
          {!isClosed ? (
            <span className="rounded-full border border-turf-700/70 bg-turf-900/60 px-2 py-0.5 text-[11px] font-semibold text-turf-400">
              Inns {inningsNum} · Over {openOver}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[11px] font-medium text-zinc-300">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Locked
            </span>
          )}
        </div>

        <p className="mt-1.5 text-[11px] text-zinc-400">
          Exact bucket: <strong className="text-turf-400">10 pts</strong> · Adjacent:{' '}
          <strong className="text-amber-300">3 pts</strong> · Locks when the over begins.
        </p>

        {existingForOpenOver ? (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-turf-800 bg-turf-900/30 px-3 py-2.5 text-xs text-turf-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Prediction locked for Over {existingForOpenOver.over_number}:{' '}
              <strong className="font-mono text-white">
                {existingForOpenOver.bucket} runs
              </strong>
            </span>
          </div>
        ) : (
          <>
            <div
              className="mt-3 grid grid-cols-3 gap-2"
              role="radiogroup"
              aria-label="Run prediction bucket"
            >
              {PREDICTION_BUCKETS.map((bucket) => {
                const active = selectedBucket === bucket;
                return (
                  <button
                    key={bucket}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={isClosed || submitting}
                    onClick={() => setSelectedBucket(bucket)}
                    className={`rounded-md border px-2 py-2.5 font-mono text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed disabled:opacity-40 ${
                      active
                        ? 'border-turf-400 bg-turf-600/25 text-white'
                        : 'border-pitch-700 bg-pitch-850 text-zinc-300 hover:border-pitch-700 hover:bg-pitch-800'
                    }`}
                  >
                    {bucket}
                    <span className="mt-0.5 block font-sans text-[10px] font-normal text-zinc-400">
                      runs
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={isClosed || submitting}
              className="mt-3 w-full rounded-md bg-turf-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
            >
              {!user
                ? 'Sign in to predict'
                : submitting
                  ? 'Submitting…'
                  : isClosed
                    ? 'Predictions closed for this innings'
                    : `Lock ${selectedBucket} runs for Over ${openOver}`}
            </button>
          </>
        )}

        {feedback && (
          <p
            role="status"
            className={`mt-2 text-xs ${feedback.type === 'ok' ? 'text-turf-400' : 'text-red-400'}`}
          >
            {feedback.text}
          </p>
        )}
      </div>

      {/* User's Recent Predictions */}
      {user && (
        <div className="rounded-lg border border-pitch-800 bg-pitch-900/40 p-3.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Your Predictions
          </h3>
          {predictions.length === 0 ? (
            <p className="text-xs text-zinc-500">
              No predictions submitted yet. Pick a bucket for the next over above.
            </p>
          ) : (
            <ul className="divide-y divide-pitch-800/70 text-xs">
              {predictions.slice(0, 8).map((pred) => {
                const isLocked =
                  pred.status === 'pending' &&
                  (pred.cycle_number < scoreboard.match.cycle_number ||
                    pred.innings < inningsNum ||
                    (openOver !== null && pred.over_number < openOver));
                return (
                  <li
                    key={pred.id}
                    className="flex items-center justify-between gap-2 py-2 tabular-nums"
                  >
                    <div>
                      <span className="font-medium text-zinc-200">
                        I{pred.innings} · Over {pred.over_number}
                      </span>
                      <span className="ml-2 rounded bg-pitch-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
                        {pred.bucket}
                      </span>
                    </div>
                    {pred.result ? (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-zinc-400">
                          Actual {pred.result.actual_runs} ({pred.result.actual_bucket})
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                            pred.result.points === 10
                              ? 'bg-turf-900 text-turf-400'
                              : pred.result.points === 3
                                ? 'bg-amber-950 text-amber-300'
                                : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          +{pred.result.points}
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                        {isLocked && <Lock className="h-3 w-3" aria-hidden="true" />}
                        {isLocked ? 'Locked' : 'Pending'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
