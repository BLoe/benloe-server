import { useState, useEffect } from 'react';
import { api } from '../services/api';
import { LoadingSpinner } from './LoadingSpinner';
import { ErrorMessage } from './ErrorMessage';
import { StandingsChart } from './StandingsChart';
import { CategoryStatsTable } from './CategoryStatsTable';
import { DebugPanel } from './DebugPanel';
import { StreamingOptimizer } from './StreamingOptimizer';
import { MatchupCenter } from './MatchupCenter';
import { AIChat } from './AIChat';
import { TradeAnalyzer } from './TradeAnalyzer';
import { PuntEngine } from './PuntEngine';
import { LeagueInsights } from './LeagueInsights';
import { SchedulePlanner } from './SchedulePlanner';
import { SeasonOutlook } from './SeasonOutlook';
import { PlayerComparison } from './PlayerComparison';
import { WaiverAdvisor } from './WaiverAdvisor';
import { TeamProfile, EnhancedCategoryTable, TrendCharts } from './category';

interface DashboardProps {
  selectedLeague: string | null;
}

type TabType = 'standings' | 'categories' | 'matchup' | 'streaming' | 'trade' | 'compare' | 'waiver' | 'punt' | 'insights' | 'schedule' | 'outlook' | 'chat' | 'debug';
type TimespanType = 'thisWeek' | 'last3Weeks' | 'season';
type CategoryViewType = 'raw' | 'profile' | 'enhanced' | 'trends';

// Valid tab types for hash routing
const VALID_TABS: TabType[] = ['standings', 'categories', 'matchup', 'streaming', 'trade', 'compare', 'waiver', 'punt', 'insights', 'schedule', 'outlook', 'chat', 'debug'];

function getTabFromHash(): TabType {
  const hash = window.location.hash.replace('#', '');
  return VALID_TABS.includes(hash as TabType) ? (hash as TabType) : 'standings';
}

export function Dashboard({ selectedLeague }: DashboardProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [standings, setStandings] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<TabType>(getTabFromHash);

  // Category stats state
  const [timespan, setTimespan] = useState<TimespanType>('thisWeek');
  const [categoryStatsData, setCategoryStatsData] = useState<any>(null);
  const [categoryStatsLoading, setCategoryStatsLoading] = useState(false);
  const [categoryView, setCategoryView] = useState<CategoryViewType>('raw');

  // Hash routing: update URL when tab changes
  useEffect(() => {
    window.location.hash = activeTab;
  }, [activeTab]);

  // Hash routing: listen for browser back/forward
  useEffect(() => {
    const handleHashChange = () => {
      setActiveTab(getTabFromHash());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  useEffect(() => {
    if (selectedLeague) {
      loadLeagueData(selectedLeague);
    }
  }, [selectedLeague]);

  // Load category stats when tab or timespan changes
  useEffect(() => {
    if (selectedLeague && activeTab === 'categories' && settings) {
      loadCategoryStats(selectedLeague, timespan);
    }
  }, [selectedLeague, activeTab, timespan, settings]);

  async function loadLeagueData(leagueKey: string) {
    try {
      setLoading(true);
      setError(null);

      const [standingsData, settingsData] = await Promise.all([
        api.fantasy.getStandings(leagueKey),
        api.fantasy.getLeagueSettings(leagueKey),
      ]);

      const standingsList = parseStandingsFromResponse(standingsData);
      setStandings(standingsList);

      const parsedSettings = parseSettingsFromResponse(settingsData);
      setSettings(parsedSettings);
    } catch (err: any) {
      console.error('Failed to load league data:', err);
      setError(err.message || 'Failed to load league data');
    } finally {
      setLoading(false);
    }
  }

  async function loadCategoryStats(leagueKey: string, selectedTimespan: TimespanType) {
    try {
      setCategoryStatsLoading(true);
      const data = await api.fantasy.getCategoryStats(leagueKey, selectedTimespan);
      console.log('Category stats data:', data);
      setCategoryStatsData(data);
    } catch (err: any) {
      console.error('Failed to load category stats:', err);
    } finally {
      setCategoryStatsLoading(false);
    }
  }

  // Helper to merge Yahoo's array-of-objects format into single object
  function mergeYahooTeamData(teamArray: any[]): any {
    if (!Array.isArray(teamArray) || teamArray.length === 0) return null;

    const propsArray = teamArray[0];
    if (!Array.isArray(propsArray)) return null;

    const merged: any = {};
    propsArray.forEach((obj: any) => {
      if (obj && typeof obj === 'object') {
        Object.assign(merged, obj);
      }
    });

    if (teamArray.length > 2 && teamArray[2]?.team_standings) {
      merged.team_standings = teamArray[2].team_standings;
    }

    if (teamArray.length > 1 && teamArray[1]?.team_stats) {
      merged.team_stats = teamArray[1].team_stats;
    }

    return merged;
  }

  // Helper to parse standings from response
  function parseStandingsFromResponse(data: any): any[] {
    try {
      const content = data?.fantasy_content;
      if (!content) return [];

      const league = content.league;
      if (!Array.isArray(league) || league.length < 2) return [];

      const standingsData = league[1].standings;
      if (!standingsData) return [];

      const teamsData = standingsData['0'].teams;
      if (!teamsData) return [];

      const count = teamsData.count || 0;
      const standings: any[] = [];

      for (let i = 0; i < count; i++) {
        if (teamsData[i] && teamsData[i].team) {
          const teamArray = teamsData[i].team;
          const merged = mergeYahooTeamData(teamArray);
          if (merged) {
            standings.push(merged);
          }
        }
      }

      return standings;
    } catch (err) {
      console.error('Error parsing standings:', err);
      return [];
    }
  }

  // Helper to parse settings/categories from response
  function parseSettingsFromResponse(data: any): any {
    try {
      const content = data?.fantasy_content;
      if (!content) return null;

      const league = content.league;
      if (!Array.isArray(league) || league.length < 2) return null;

      const settings = league[1].settings;
      if (!settings || !Array.isArray(settings) || settings.length === 0) return null;

      return settings[0];
    } catch (err) {
      console.error('Error parsing settings:', err);
      return null;
    }
  }

  // Extract stat categories from settings
  function getStatCategories(): any[] {
    if (!settings?.stat_categories?.stats) return [];

    const stats = settings.stat_categories.stats;

    // stats is a regular array of { stat: {...} } objects
    return stats.map((s: any) => s.stat).filter((stat: any) => stat);
  }

  if (!selectedLeague) {
    return (
      <div className="card text-center py-12">
        <p className="text-gray-400">Select a league to view data</p>
      </div>
    );
  }

  if (loading) {
    return <LoadingSpinner message="Loading league data..." />;
  }

  if (error) {
    return <ErrorMessage message={error} />;
  }

  const tabs: { id: TabType; label: string; testId?: string }[] = [
    { id: 'standings', label: 'Standings' },
    { id: 'categories', label: 'Categories' },
    { id: 'matchup', label: 'Matchup', testId: 'matchup-tab' },
    { id: 'streaming', label: 'Streaming', testId: 'streaming-tab' },
    { id: 'trade', label: 'Trade', testId: 'trade-tab' },
    { id: 'compare', label: 'Compare', testId: 'compare-tab' },
    { id: 'waiver', label: 'Waivers', testId: 'waiver-tab' },
    { id: 'punt', label: 'Punt', testId: 'punt-tab' },
    { id: 'insights', label: 'Insights', testId: 'insights-tab' },
    { id: 'schedule', label: 'Schedule', testId: 'schedule-tab' },
    { id: 'outlook', label: 'Outlook', testId: 'outlook-tab' },
    { id: 'chat', label: 'AI Chat', testId: 'chat-tab' },
    { id: 'debug', label: 'Debug' },
  ];

  const categories = getStatCategories();

  // Build dynamic timespan labels with week numbers
  const currentWeek = categoryStatsData?.currentWeek;
  const weeksIncluded = categoryStatsData?.weeksIncluded || [];

  const getTimespanLabel = (value: TimespanType): string => {
    switch (value) {
      case 'thisWeek':
        return currentWeek ? `Week ${currentWeek}` : 'This Week';
      case 'last3Weeks':
        if (weeksIncluded.length > 0 && timespan === 'last3Weeks') {
          const start = Math.min(...weeksIncluded);
          const end = Math.max(...weeksIncluded);
          return `Weeks ${start}-${end}`;
        }
        if (currentWeek) {
          const start = Math.max(1, currentWeek - 2);
          return `Weeks ${start}-${currentWeek}`;
        }
        return 'Last 3 Weeks';
      case 'season':
        return 'Full Season';
      default:
        return value;
    }
  };

  const timespanOptions: { value: TimespanType; label: string }[] = [
    { value: 'thisWeek', label: getTimespanLabel('thisWeek') },
    { value: 'last3Weeks', label: getTimespanLabel('last3Weeks') },
    { value: 'season', label: 'Full Season' },
  ];

  return (
    <div className="space-y-6">
      {/* Tab Navigation */}
      <div className="flex items-center gap-1 p-1 bg-court-base rounded-lg w-fit">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`tab ${activeTab === tab.id ? 'tab-active' : ''}`}
            data-testid={tab.testId}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'standings' && (
        <div className="card">
          <h2 className="font-display text-xl font-semibold text-gray-100 mb-6">
            League Standings
          </h2>
          {standings.length > 0 ? (
            <StandingsChart standings={standings} />
          ) : (
            <p className="text-gray-400">No standings data available</p>
          )}
        </div>
      )}

      {activeTab === 'categories' && (
        <div className="space-y-6">
          {/* View Toggle */}
          <div className="card">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-semibold text-gray-100">
                Category Analysis
              </h2>
              <div className="flex items-center gap-4">
                {/* View Toggle */}
                <div className="flex gap-1 bg-court-base rounded-lg p-1" data-testid="category-view-toggle">
                  <button
                    onClick={() => setCategoryView('profile')}
                    className={`px-3 py-1.5 text-xs rounded-sm transition-colors ${
                      categoryView === 'profile'
                        ? 'bg-hawk-orange text-white'
                        : 'text-gray-400 hover:text-gray-200'
                    }`}
                    data-testid="category-view-profile"
                  >
                    My Profile
                  </button>
                  <button
                    onClick={() => setCategoryView('enhanced')}
                    className={`px-3 py-1.5 text-xs rounded-sm transition-colors ${
                      categoryView === 'enhanced'
                        ? 'bg-hawk-orange text-white'
                        : 'text-gray-400 hover:text-gray-200'
                    }`}
                    data-testid="category-view-enhanced"
                  >
                    League Table
                  </button>
                  <button
                    onClick={() => setCategoryView('trends')}
                    className={`px-3 py-1.5 text-xs rounded-sm transition-colors ${
                      categoryView === 'trends'
                        ? 'bg-hawk-orange text-white'
                        : 'text-gray-400 hover:text-gray-200'
                    }`}
                    data-testid="category-view-trends"
                  >
                    Trends
                  </button>
                  <button
                    onClick={() => setCategoryView('raw')}
                    className={`px-3 py-1.5 text-xs rounded-sm transition-colors ${
                      categoryView === 'raw'
                        ? 'bg-hawk-orange text-white'
                        : 'text-gray-400 hover:text-gray-200'
                    }`}
                    data-testid="category-view-raw"
                  >
                    Raw Stats
                  </button>
                </div>

                {/* Timespan selector - only for raw view */}
                {categoryView === 'raw' && (
                  <select
                    value={timespan}
                    onChange={(e) => setTimespan(e.target.value as TimespanType)}
                    className="select text-sm"
                  >
                    {timespanOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>

          {/* Profile View */}
          {categoryView === 'profile' && (
            <TeamProfile leagueKey={selectedLeague} />
          )}

          {/* Enhanced Table View */}
          {categoryView === 'enhanced' && (
            <div className="card">
              <EnhancedCategoryTable leagueKey={selectedLeague} />
            </div>
          )}

          {/* Trends View */}
          {categoryView === 'trends' && (
            <TrendCharts leagueKey={selectedLeague} />
          )}

          {/* Raw Stats View (existing) */}
          {categoryView === 'raw' && (
            <div className="card">
              {categoryStatsLoading ? (
                <LoadingSpinner message="Loading category stats..." />
              ) : categoryStatsData && categories.length > 0 ? (
                <CategoryStatsTable
                  categoryStatsData={categoryStatsData}
                  categories={categories}
                  timespan={timespan}
                />
              ) : (
                <p className="text-gray-400">No category stats available</p>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'matchup' && <MatchupCenter selectedLeague={selectedLeague} />}

      {activeTab === 'streaming' && <StreamingOptimizer selectedLeague={selectedLeague} />}

      {activeTab === 'trade' && <TradeAnalyzer selectedLeague={selectedLeague} />}

      {activeTab === 'compare' && <PlayerComparison selectedLeague={selectedLeague} />}

      {activeTab === 'waiver' && <WaiverAdvisor selectedLeague={selectedLeague} />}

      {activeTab === 'punt' && <PuntEngine selectedLeague={selectedLeague} />}

      {activeTab === 'insights' && <LeagueInsights selectedLeague={selectedLeague} />}

      {activeTab === 'schedule' && <SchedulePlanner selectedLeague={selectedLeague} />}

      {activeTab === 'outlook' && <SeasonOutlook selectedLeague={selectedLeague} />}

      {activeTab === 'chat' && <AIChat selectedLeague={selectedLeague} />}

      {activeTab === 'debug' && <DebugPanel selectedLeague={selectedLeague} />}
    </div>
  );
}
