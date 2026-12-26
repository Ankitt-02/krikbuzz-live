import { useState } from 'react';
import {
  AlertCircle,
  ClipboardList,
  Loader2,
  MessageSquare,
  Radio,
  Sparkles,
  Target,
} from 'lucide-react';
import { MatchHeader } from './components/MatchHeader';
import { ScoreboardBanner } from './components/ScoreboardBanner';
import { BallFeed } from './components/BallFeed';
import { ScorecardView } from './components/ScorecardView';
import { PredictionPanel } from './components/PredictionPanel';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { FanChatPanel } from './components/FanChatPanel';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthModal } from './components/AuthModal';
import { useAuth } from './hooks/useAuth';
import { useMatchRealtime } from './hooks/useMatchRealtime';
import { useWicketNotifications } from './hooks/useWicketNotifications';

const DEFAULT_MATCH_ID = 'demo';

type MainTab = 'commentary' | 'scorecard' | 'ask';
type MobileTab = 'commentary' | 'scorecard' | 'predict' | 'chat' | 'ask';

export function App() {
  const { token, user, login, signup, logout } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const [mainTab, setMainTab] = useState<MainTab>('commentary');
  const [mobileTab, setMobileTab] = useState<MobileTab>('commentary');
  const notifications = useWicketNotifications(DEFAULT_MATCH_ID);

  const {
    scoreboard,
    balls,
    leaderboard,
    leaderboardLoading,
    leaderboardError,
    predictions,
    chatMessages,
    connectionState,
    lastSeq,
    loading,
    error,
    isOfflineCached,
    lastBallFlash,
    pendingCommentarySeqs,
    refreshScoreboard,
    refreshPredictions,
    refreshLeaderboard,
  } = useMatchRealtime({
    matchId: DEFAULT_MATCH_ID,
    token,
    onWicket: notifications.notifyWicket,
  });

  const handlePredictionSubmitted = () => {
    void refreshPredictions();
    void refreshLeaderboard();
  };

  const compactScoreLabel =
    scoreboard?.activeInnings
      ? `${scoreboard.activeInnings.battingTeam === scoreboard.match.team_a ? scoreboard.match.team_a_short : scoreboard.match.team_b_short} ${scoreboard.activeInnings.totalRuns}/${scoreboard.activeInnings.wickets} (${scoreboard.activeInnings.overs})`
      : null;

  return (
    <div className="min-h-screen bg-pitch-950 text-zinc-100">
      <MatchHeader
        connectionState={connectionState}
        lastSeq={lastSeq}
        isDemo={scoreboard?.match.is_demo ?? true}
        user={user}
        notificationsSupported={notifications.supported}
        notificationsEnabled={notifications.enabled}
        notificationPermission={notifications.permission}
        onToggleNotifications={() => void notifications.toggle()}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={logout}
      />

      {isOfflineCached && (
        <div
          role="status"
          className="border-b border-amber-700/60 bg-amber-950/60 px-3 py-1.5 text-center text-[11px] font-medium text-amber-200"
        >
          Offline mode — displaying your last saved scorecard snapshot. Reconnecting automatically…
        </div>
      )}

      {loading ? (
        <main className="mx-auto flex max-w-7xl flex-col items-center justify-center px-4 py-24 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-turf-400" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-zinc-300">Loading live match centre…</p>
        </main>
      ) : error && !scoreboard ? (
        <main className="mx-auto max-w-xl px-4 py-16">
          <div role="alert" className="border-y border-red-800/70 bg-red-950/40 p-6 text-center">
            <AlertCircle className="mx-auto h-7 w-7 text-red-400" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-white">Unable to connect to match feed</h2>
            <p className="mt-1 text-xs text-red-200/90">{error}</p>
            <button
              type="button"
              onClick={() => void refreshScoreboard()}
              className="mt-4 rounded bg-turf-600 px-4 py-2 text-xs font-semibold text-white hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400"
            >
              Retry
            </button>
          </div>
        </main>
      ) : scoreboard ? (
        <>
          {/* Mobile dedicated full-height Chat destination */}
          {mobileTab === 'chat' && (
            <div className="lg:hidden">
              <FanChatPanel
                matchId={DEFAULT_MATCH_ID}
                messages={chatMessages}
                user={user}
                token={token}
                connectionState={connectionState}
                variant="mobile-full"
                compactScoreLabel={compactScoreLabel}
                onOpenAuth={() => setAuthOpen(true)}
              />
            </div>
          )}

          {/* Desktop viewport-locked split shell + Mobile stacked flow */}
          <div
            className={`mx-auto max-w-7xl lg:relative lg:grid lg:h-[calc(100dvh-57px)] lg:grid-cols-12 lg:overflow-hidden ${
              mobileTab === 'chat' ? 'hidden lg:grid' : 'block'
            }`}
          >
            {/* Primary Column: Scoreboard + Commentary / Scorecard / Ask (independently scrollable on desktop) */}
            <div className="lg:relative lg:col-span-8 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:overflow-y-auto lg:overscroll-contain">
              <ScoreboardBanner scoreboard={scoreboard} lastBallFlash={lastBallFlash} />

              <main className="px-3 pb-20 pt-3 sm:px-4 lg:flex-1 lg:pb-6 lg:pt-3">
                {/* Desktop Primary Tabs */}
                <div className="mb-3 hidden items-center gap-1 border-b border-white/10 lg:flex" role="tablist">
                  {(
                    [
                      { id: 'commentary', label: 'Ball-by-Ball Commentary', icon: Radio },
                      { id: 'scorecard', label: 'Scorecard', icon: ClipboardList },
                      { id: 'ask', label: 'Ask the Match', icon: Sparkles },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => {
                    const active = mainTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setMainTab(id)}
                        className={`flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-inset focus:ring-turf-500 ${
                          active
                            ? 'border-turf-400 text-white'
                            : 'border-transparent text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Desktop Primary View */}
                <div className="hidden lg:block">
                  {mainTab === 'commentary' && (
                    <BallFeed
                      balls={balls}
                      innings={scoreboard.innings}
                      match={scoreboard.match}
                      pendingCommentarySeqs={pendingCommentarySeqs}
                    />
                  )}
                  {mainTab === 'scorecard' && (
                    <ScorecardView match={scoreboard.match} innings={scoreboard.innings} />
                  )}
                  {mainTab === 'ask' && <AskMatchPanel matchId={DEFAULT_MATCH_ID} />}
                </div>

                {/* Mobile Active View (excluding dedicated Chat above) */}
                <div className="lg:hidden">
                  {mobileTab === 'commentary' && (
                    <BallFeed
                      balls={balls}
                      innings={scoreboard.innings}
                      match={scoreboard.match}
                      pendingCommentarySeqs={pendingCommentarySeqs}
                    />
                  )}
                  {mobileTab === 'scorecard' && (
                    <ScorecardView match={scoreboard.match} innings={scoreboard.innings} />
                  )}
                  {mobileTab === 'predict' && (
                    <div className="space-y-4">
                      <PredictionPanel
                        matchId={DEFAULT_MATCH_ID}
                        scoreboard={scoreboard}
                        predictions={predictions}
                        user={user}
                        token={token}
                        onOpenAuth={() => setAuthOpen(true)}
                        onSubmitted={handlePredictionSubmitted}
                      />
                      <LeaderboardPanel
                        entries={leaderboard}
                        currentUserId={user?.id}
                        loading={leaderboardLoading}
                        error={leaderboardError}
                        onRetry={() => void refreshLeaderboard()}
                      />
                    </div>
                  )}
                  {mobileTab === 'ask' && <AskMatchPanel matchId={DEFAULT_MATCH_ID} />}
                </div>
              </main>
            </div>

            {/* Desktop Persistent Viewport-Height Engagement Rail: Predictions + Leaderboard + Live Fan Chat */}
            <aside
              aria-label="Predictions, leaderboard, and live fan chat"
              className="hidden lg:col-span-4 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:overflow-hidden lg:border-l lg:border-white/10 lg:bg-pitch-950/60"
            >
              <div className="shrink-0">
                <PredictionPanel
                  matchId={DEFAULT_MATCH_ID}
                  scoreboard={scoreboard}
                  predictions={predictions}
                  user={user}
                  token={token}
                  onOpenAuth={() => setAuthOpen(true)}
                  onSubmitted={handlePredictionSubmitted}
                />
              </div>
              <div className="shrink-0">
                <LeaderboardPanel
                  entries={leaderboard}
                  currentUserId={user?.id}
                  loading={leaderboardLoading}
                  error={leaderboardError}
                  onRetry={() => void refreshLeaderboard()}
                />
              </div>
              <FanChatPanel
                matchId={DEFAULT_MATCH_ID}
                messages={chatMessages}
                user={user}
                token={token}
                connectionState={connectionState}
                variant="sidebar"
                onOpenAuth={() => setAuthOpen(true)}
              />
            </aside>
          </div>

          {/* Single Mobile Bottom Navigation Bar (zero duplicate navs, safe-area inset respected) */}
          <nav
            role="tablist"
            aria-label="Match sections"
            className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-white/10 bg-pitch-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
          >
            {(
              [
                { id: 'commentary', label: 'Live', ariaLabel: 'Live commentary', icon: Radio },
                { id: 'scorecard', label: 'Card', ariaLabel: 'Scorecard', icon: ClipboardList },
                { id: 'predict', label: 'Play', ariaLabel: 'Predictions and leaderboard', icon: Target },
                { id: 'chat', label: 'Chat', ariaLabel: 'Fan chat', icon: MessageSquare },
                { id: 'ask', label: 'Ask', ariaLabel: 'Ask the Match', icon: Sparkles },
              ] as const
            ).map(({ id, label, ariaLabel, icon: Icon }) => {
              const active = mobileTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={ariaLabel}
                  onClick={() => setMobileTab(id)}
                  className={`flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 border-t-2 text-[11px] font-semibold transition focus:outline-none focus:ring-2 focus:ring-inset focus:ring-turf-500 ${
                    active
                      ? 'border-turf-400 text-turf-400'
                      : 'border-transparent text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </nav>
        </>
      ) : null}

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onLogin={login}
        onSignup={signup}
      />
    </div>
  );
}

export default App;
