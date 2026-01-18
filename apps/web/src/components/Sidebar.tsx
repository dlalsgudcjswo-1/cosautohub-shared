import React from 'react';
import { LayoutDashboard, ShoppingBag, FileText, Megaphone, TrendingUp, Rss, Users, Database, LogOut } from 'lucide-react';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  user?: { email: string; name?: string } | null;
  profile?: { brandName?: string | null } | null;
  onLogout?: () => void;
}

export function Sidebar({ activeTab, setActiveTab, user, profile, onLogout }: SidebarProps) {
  const navItems = [
    { id: 'home', label: '홈', icon: LayoutDashboard },
    { id: 'item', label: '아이템', icon: ShoppingBag },
    { id: 'detail', label: '상세페이지', icon: FileText },
    { id: 'promo', label: '홍보', icon: Megaphone },
    { id: 'sales', label: '매출/전환', icon: TrendingUp },
    { id: 'trends', label: '트렌드', icon: Rss },
    { id: 'influencers', label: '인플루언서', icon: Users },
    { id: 'collect', label: '수집 설정', icon: Database },
  ];

  const displayName = profile?.brandName || user?.name || user?.email || '사용자';

  return (
    <div className="w-[280px] h-full bg-[#f8f9fa] border-r border-[#e0e3e7] flex flex-col p-4 shadow-sm z-10 shrink-0">
      <div className="mb-8 px-4 pt-2">
        <h1 className="text-xl font-bold text-[#0056b3] tracking-tight flex items-center gap-2">
          <div className="w-8 h-8 bg-[#0056b3] rounded-xl flex items-center justify-center text-white text-lg">B</div>
          Beauty Next
        </h1>
      </div>

      <nav className="flex-1 space-y-2 overflow-y-auto custom-scrollbar">
        {navItems.map((item) => (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={`w-full flex items-center gap-4 px-6 py-4 rounded-full text-sm font-bold transition-all duration-200 relative overflow-hidden group ${
              activeTab === item.id
                ? 'bg-[#d3e3fd] text-[#041e49]'
                : 'text-slate-500 hover:bg-[#e8def8]/50 hover:text-[#1d1b20]'
            }`}
          >
            <item.icon size={24} strokeWidth={activeTab === item.id ? 2.5 : 2} className="relative z-10" />
            <span className="tracking-wide relative z-10">{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="mt-auto p-4 space-y-3">
        <div className="flex items-center gap-3 p-3 rounded-[20px] bg-white border border-[#e0e3e7] shadow-sm">
          <div className="w-10 h-10 rounded-full bg-slate-200 overflow-hidden shrink-0 border border-slate-100">
            <img
              src="https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=100&h=100&fit=crop&q=80"
              alt="Profile"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[#1a1c1e] truncate">{displayName}</p>
            <p className="text-xs text-slate-500 truncate">{user?.email || '—'}</p>
          </div>
        </div>

        {onLogout && (
          <button
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 h-11 rounded-[16px] bg-white border border-[#e0e3e7] text-sm font-bold text-slate-700 hover:shadow-sm"
          >
            <LogOut size={18} />
            로그아웃
          </button>
        )}
      </div>
    </div>
  );
}
