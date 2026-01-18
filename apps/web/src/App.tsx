import React, { useEffect, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { Dashboard } from './components/Dashboard';
import { ItemScreen } from './components/ItemScreen';
import { DetailScreen } from './components/DetailScreen';
import { PromoScreen } from './components/PromoScreen';
import { SalesScreen } from './components/SalesScreen';
import { LoginScreen } from './components/LoginScreen';
import { SignupScreen } from './components/SignupScreen';
import { OnboardingScreen, type OnboardingData } from './components/OnboardingScreen';
import { TrendsFeedScreen } from './components/TrendsFeedScreen';
import { CollectScreen } from './components/CollectScreen';
import { InfluencersScreen } from './components/InfluencersScreen';
import { login, me, register, updateProfile, type User, type Profile } from './lib/api';

const TOKEN_KEY = 'beautydata_token';

function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<any | null>(null);
  const [bootLoading, setBootLoading] = useState<boolean>(true);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const ALLOWED_TABS = new Set(['home', 'item', 'detail', 'promo', 'sales', 'trends', 'influencers', 'collect']);

  const [activeTab, setActiveTab] = useState(() => {
    try {
      const t = new URLSearchParams(window.location.search).get('tab') || 'home';
      return ALLOWED_TABS.has(t) ? t : 'home';
    } catch {
      return 'home';
    }
  });

  useEffect(() => {
    const bootstrap = async () => {
      if (!token) {
        setBootLoading(false);
        return;
      }
      setBootLoading(true);
      try {
        const m = await me(token);
        setUser(m.user);
        setProfile(m.profile || null);
      } catch (e) {
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setUser(null);
        setProfile(null);
      } finally {
        setBootLoading(false);
      }
    };

    bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Sync active tab to URL (state persistence on refresh)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      params.set('tab', activeTab);
      const qs = params.toString();
      const next = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
      window.history.replaceState({}, '', next);
    } catch {
      // ignore
    }
  }, [activeTab]);

  const handleLogin = async (email: string, password: string) => {
    const r = await login(email, password);
    localStorage.setItem(TOKEN_KEY, r.token);
    setToken(r.token);
    const m = await me(r.token);
    setUser(m.user);
    setProfile(m.profile || null);
  };

  const handleSignup = async (email: string, password: string, name?: string) => {
    const r = await register(email, password, name);
    localStorage.setItem(TOKEN_KEY, r.token);
    setToken(r.token);
    const m = await me(r.token);
    setUser(m.user);
    setProfile(m.profile || null);
  };

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setProfile(null);
    setActiveTab('home');
    setAuthMode('login');
  };

  const handleOnboardingComplete = async (data: OnboardingData) => {
    if (!token) throw new Error('No token');

    const payload: Profile = {
      brandName: data.brandName,
      keywords: data.keywords,
      category: data.category,
      targetIssues: data.targetIssues,
      targetAudience: data.targetAudience,
      snsLinks: data.snsLinks,

      productName: data.productName,
      productCategory: data.productCategory,
      productIngredients: data.productIngredients,
      productFeatures: data.productFeatures,

      salesChannels: data.salesChannels,
      referenceBrand: data.referenceBrand,
      referenceBrandLink: data.referenceBrandLink,

      goals: data.goals,
      customGoal: data.customGoal,
    };

    const r = await updateProfile(token, payload);
    setUser(r.user);
    setProfile(r.profile || null);
    setActiveTab('home');
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen w-full bg-white flex items-center justify-center">
        <div className="text-slate-600 font-medium">초기화 중...</div>
      </div>
    );
  }

  const isLoggedIn = Boolean(token && user);

  if (!isLoggedIn) {
    if (authMode === 'signup') {
      return <SignupScreen onSignup={handleSignup} onGoToLogin={() => setAuthMode('login')} />;
    }

    return <LoginScreen onLogin={handleLogin} onGoToSignup={() => setAuthMode('signup')} />;
  }

  if (!user?.onboardingComplete) {
    return <OnboardingScreen onComplete={handleOnboardingComplete} />;
  }

  return (
    <div className="flex h-screen w-full bg-[#f8f9fa] font-sans text-slate-800 overflow-hidden">
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} user={user} profile={profile} onLogout={handleLogout} />
      <main className="flex-1 h-full overflow-y-auto">
        {activeTab === 'home' && token && <Dashboard token={token} onGoToCollect={() => setActiveTab('collect')} />}
        {activeTab === 'item' && token && <ItemScreen token={token} />}
        {activeTab === 'detail' && token && <DetailScreen token={token} />}
        {activeTab === 'promo' && token && <PromoScreen token={token} />}
          {activeTab === 'sales' && <SalesScreen token={token} />}
        {activeTab === 'trends' && token && <TrendsFeedScreen token={token} onGoToCollect={() => setActiveTab('collect')} />}
        {activeTab === 'influencers' && token && <InfluencersScreen token={token} />}
        {activeTab === 'collect' && token && <CollectScreen token={token} onGoToTrends={() => setActiveTab('trends')} />}
      </main>
    </div>
  );
}

export default App;
