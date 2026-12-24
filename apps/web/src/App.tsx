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

const DEFAULT_MATCH_ID = 'demo';

type MainTab = 'commentary' | 'scorecard' | 'ask';
type SideTab = 'predict' | 'chat';
type MobileTab = 'commentary' | 'scorecard' | 'predict' | 'chat' | 'ask';

export function App() {
  const { token, user, login, signup, logout } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const [mainTab, setMainTab] = useState<MainTab>('commentary');
  const [sideTab, setSideTab] = useState<SideTab>('predict');
  const [mobileTab, setMobileTab] = useState<MobileTab>('commentary');

  const {
    scoreboard,
    balls,
    leaderboard,
    predictions,
    chatMessages,
    connectionState,
    lastSeq,
    loading,
    error,
    lastBallFlash,
    refreshScoreboard,
    refreshPredictions,
    refreshLeaderboard,
  } = useMatchRealtime({ matchId: DEFAULT_MATCH_ID, token });

  const handlePredictionSubmitted = () => {
    void refreshPredictions();
    void refreshLeaderboard();
  };

  return (
    <div className="min-h-screen bg-pitch-950 text-zinc-100">
      <MatchHeader
        connectionState={connectionState}
        lastSeq={lastSeq}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={logout}
      />

      {loading ? (
        <main className="mx-auto flex max-w-7xl flex-col items-center justify-center px-4 py-24 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-turf-400" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-zinc-300">Loading live match centre…</p>
        </main>
      ) : error && !scoreboard ? (
        <main className="mx-auto max-w-xl px-4 py-16">
          <div role="alert" className="rounded-lg border border-red-800/70 bg-red-950/40 p-6 text-center">
            <AlertCircle className="mx-auto h-7 w-7 text-red-400" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-white">Unable to connect to match feed</h2>
            <p className="mt-1 text-xs text-red-200/90">{error}</p>
            <button
              type="button"
              onClick={() => void refreshScoreboard()}
              className="mt-4 rounded-md bg-turf-600 px-4 py-2 text-xs font-semibold text-white hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400"
            >
              Retry
            </button>
          </div>
        </main>
      ) : scoreboard ? (
        <>
          <ScoreboardBanner scoreboard={scoreboard} lastBallFlash={lastBallFlash} />

          {/* Mobile Tab Bar */}
          <nav
            aria-label="Match sections"
            className="sticky top-14 z-20 flex overflow-x-auto border-b border-pitch-800 bg-pitch-950/95 px-2 backdrop-blur-md lg:hidden"
          >
            {(
              [
                { id: 'commentary', label: 'Live', icon: Radio },
                { id: 'scorecard', label: 'Scorecard', icon: ClipboardList },
                { id: 'predict', label: 'Predict', icon: Target },
                { id: 'chat', label: 'Chat', icon: MessageSquare },
                { id: 'ask', label: 'Ask AI', icon: Sparkles },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = mobileTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMobileTab(id)}
                  className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition ${
                    active
                      ? 'border-turf-400 text-turf-400'
                      : 'border-transparent text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Desktop 2-Column Layout + Mobile Active View */}
          <main className="mx-auto max-w-7xl px-4 py-5">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Primary Column */}
              <div className="lg:col-span-8">
                {/* Desktop Primary Tabs */}
                <div className="mb-4 hidden items-center gap-1 border-b border-pitch-800 lg:flex" role="tablist">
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
                        className={`flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-semibold transition ${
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

                {/* Desktop View */}
                <div className="hidden lg:block">
                  {mainTab === 'commentary' && (
                    <BallFeed balls={balls} innings={scoreboard.innings} />
                  )}
                  {mainTab === 'scorecard' && (
                    <ScorecardView innings={scoreboard.innings} />
                  )}
                  {mainTab === 'ask' && <AskMatchPanel matchId={DEFAULT_MATCH_ID} />}
                </div>

                {/* Mobile View */}
                <div className="lg:hidden">
                  {mobileTab === 'commentary' && (
                    <BallFeed balls={balls} innings={scoreboard.innings} />
                  )}
                  {mobileTab === 'scorecard' && (
                    <ScorecardView innings={scoreboard.innings} />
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
                      <LeaderboardPanel entries={leaderboard} currentUserId={user?.id} />
                    </div>
                  )}
                  {mobileTab === 'chat' && (
                    <FanChatPanel
                      matchId={DEFAULT_MATCH_ID}
                      messages={chatMessages}
                      user={user}
                      token={token}
                      onOpenAuth={() => setAuthOpen(true)}
                    />
                  )}
                  {mobileTab === 'ask' && <AskMatchPanel matchId={DEFAULT_MATCH_ID} />}
                </div>
              </div>

              {/* Desktop Sidebar: Predictions / Leaderboard / Chat */}
              <aside className="hidden space-y-4 lg:col-span-4 lg:block">
                <div className="grid grid-cols-2 rounded-lg border border-pitch-800 bg-pitch-900 p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setSideTab('predict')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                      sideTab === 'predict'
                        ? 'bg-pitch-800 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Target className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Predictions</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSideTab('chat')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                      sideTab === 'chat'
                        ? 'bg-pitch-800 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Fan Chat</span>
                  </button>
                </div>

                {sideTab === 'predict' ? (
                  <>
                    <PredictionPanel
                      matchId={DEFAULT_MATCH_ID}
                      scoreboard={scoreboard}
                      predictions={predictions}
                      user={user}
                      token={token}
                      onOpenAuth={() => setAuthOpen(true)}
                      onSubmitted={handlePredictionSubmitted}
                    />
                    <LeaderboardPanel entries={leaderboard} currentUserId={user?.id} />
                  </>
                ) : (
                  <FanChatPanel
                    matchId={DEFAULT_MATCH_ID}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    onOpenAuth={() => setAuthOpen(true)}
                  />
                )}
              </aside>
            </div>
          </main>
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
