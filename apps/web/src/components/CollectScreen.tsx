import React, { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Play, Trash2, CheckCircle2, XCircle, Clock3, KeyRound } from 'lucide-react';
import {
  adminExportSnapshot,
  adminCollectCustomAll,
  adminCollectGlobal,
  createCollection,
  deleteCollection,
  listCollections,
  listRuns,
  runCollection,
  runPersonalCollect,
  updateCollection,
  getRun,
  type UserCollection,
} from '../lib/api';

const ADMIN_TOKEN_KEY = 'beautydata_admin_token';

function asQueryArray(text: string): string[] {
  const raw = text
    .split(/[\n,]/g)
    .map((s) => s.trim())
    .filter(Boolean);
  // De-dup, preserve order
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of raw) {
    const key = q.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out.slice(0, 10);
}

function formatDT(s?: string | null) {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return s;
  }
}

function runStatusBadge(status?: string | null) {
  if (status === 'SUCCEEDED') return { text: '성공', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
  if (status === 'RUNNING') return { text: '실행 중', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
  if (status === 'FAILED') return { text: '실패', cls: 'bg-red-50 text-red-700 border-red-200' };
  return { text: '—', cls: 'bg-slate-50 text-slate-600 border-slate-200' };
}

export function CollectScreen({ token, onGoToTrends }: { token: string; onGoToTrends?: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collections, setCollections] = useState<UserCollection[]>([]);

  const [runs, setRuns] = useState<any[]>([]);

  const [createName, setCreateName] = useState('');
  const [createQueries, setCreateQueries] = useState('');
  const [createTarget, setCreateTarget] = useState<number>(20);
  const [srcNews, setSrcNews] = useState(true);
  const [srcBlog, setSrcBlog] = useState(true);
  const [srcShop, setSrcShop] = useState(false);
  const [srcGoogle, setSrcGoogle] = useState(true);
  const [srcKg, setSrcKg] = useState(false);
  const [srcYoutube, setSrcYoutube] = useState(false);

  const [adminToken, setAdminToken] = useState<string>(() => localStorage.getItem(ADMIN_TOKEN_KEY) || '');
  const [adminBusy, setAdminBusy] = useState(false);
  const [snapshotResult, setSnapshotResult] = useState<any | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await listCollections(token);
      setCollections(r.items || []);

      // Runs are optional; if endpoint fails, ignore.
      try {
        const rr = await listRuns(token, { limit: 10 });
        setRuns(rr.items || []);
      } catch {
        setRuns([]);
      }
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const sources = useMemo(() => {
    const out: string[] = [];
    if (srcNews) out.push('NAVER_NEWS');
    if (srcBlog) out.push('NAVER_BLOG');
    if (srcShop) out.push('NAVER_SHOP');
    if (srcGoogle) out.push('GOOGLE_CSE');
    if (srcKg) out.push('GOOGLE_KG');
    if (srcYoutube) out.push('YOUTUBE');
    return out;
  }, [srcNews, srcBlog, srcShop, srcGoogle, srcKg, srcYoutube]);

  const handleCreate = async () => {
    const queries = asQueryArray(createQueries);
    if (!createName.trim()) {
      alert('이름을 입력하세요.');
      return;
    }
    if (queries.length === 0) {
      alert('키워드/쿼리를 1개 이상 입력하세요.');
      return;
    }
    if (sources.length === 0) {
      alert('소스를 1개 이상 선택하세요.');
      return;
    }

    try {
      await createCollection(token, {
        name: createName.trim(),
        queries,
        sources,
        targetCount: createTarget,
      });
      setCreateName('');
      setCreateQueries('');
      setCreateTarget(20);
      setSrcNews(true);
      setSrcBlog(true);
      setSrcShop(false);
      await refresh();
    } catch (e: any) {
      alert(String(e?.message || e));
    }
  };

  const pollRunUntilDone = async (runId: string) => {
    const start = Date.now();
    while (Date.now() - start < 1000 * 60) {
      try {
        const r = await getRun(token, runId);
        const st = r.run?.status;
        if (st && st !== 'RUNNING') return st;
      } catch {
        // ignore
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return 'RUNNING';
  };

  const handleRun = async (c: UserCollection) => {
    try {
      const r = await runCollection(token, c.id);
      await pollRunUntilDone(r.runId);
      await refresh();
      if (onGoToTrends) onGoToTrends();
    } catch (e: any) {
      alert(String(e?.message || e));
    }
  };

  const handleToggleEnabled = async (c: UserCollection) => {
    try {
      await updateCollection(token, c.id, { enabled: !c.enabled });
      await refresh();
    } catch (e: any) {
      alert(String(e?.message || e));
    }
  };

  const handleDelete = async (c: UserCollection) => {
    if (!confirm(`'${c.name}' 수집 설정을 삭제할까요?\n연결된 CUSTOM 아이템/실행 이력도 함께 삭제됩니다.`)) return;
    try {
      await deleteCollection(token, c.id);
      await refresh();
    } catch (e: any) {
      alert(String(e?.message || e));
    }
  };

  const handleRunPersonal = async () => {
    try {
      const r = await runPersonalCollect(token);
      if (r.runId) {
        await pollRunUntilDone(r.runId);
      }
      await refresh();
      if (onGoToTrends) onGoToTrends();
    } catch (e: any) {
      alert(String(e?.message || e));
    }
  };

  const handleAdminCollect = async (kind: 'global' | 'custom') => {
    if (!adminToken.trim()) {
      alert('OPS_ADMIN_TOKEN을 입력하세요.');
      return;
    }
    setAdminBusy(true);
    try {
      localStorage.setItem(ADMIN_TOKEN_KEY, adminToken.trim());
      if (kind === 'global') {
        await adminCollectGlobal(adminToken.trim());
      } else {
        await adminCollectCustomAll(adminToken.trim());
      }
      await refresh();
      alert('요청 완료. 서버 로그/수집 이력에서 결과를 확인하세요.');
    } catch (e: any) {
      alert(String(e?.message || e));
    } finally {
      setAdminBusy(false);
    }
  };

  const handleSnapshotExport = async () => {
    if (!adminToken.trim()) {
      alert('OPS_ADMIN_TOKEN을 입력하세요.');
      return;
    }
    setAdminBusy(true);
    setSnapshotError(null);
    setSnapshotResult(null);
    try {
      localStorage.setItem(ADMIN_TOKEN_KEY, adminToken.trim());
      const r = await adminExportSnapshot(adminToken.trim());
      setSnapshotResult(r);
    } catch (e: any) {
      setSnapshotError(String(e?.message || e));
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <div className="p-6 lg:p-10 w-full max-w-[1850px] mx-auto space-y-8 h-full flex flex-col overflow-y-auto custom-scrollbar">
      <header className="mb-2 shrink-0 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-3xl font-bold text-[#1a1c1e]">수집 설정</h2>
          <p className="text-[#475467] mt-2 text-lg">사용자 맞춤형 API 수집을 추가/실행하고 결과를 트렌드 화면에 반영합니다.</p>
        </div>
        <button
          onClick={refresh}
          className="px-4 py-2 rounded-xl bg-[#0056b3] text-white text-sm font-semibold hover:bg-[#004085] flex items-center gap-2"
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          새로고침
        </button>
      </header>

      {error && (
        <div className="bg-white border border-red-200 text-red-700 p-4 rounded-2xl">
          <div className="font-bold mb-1">수집 설정을 불러오지 못했습니다</div>
          <div className="text-sm">{error}</div>
        </div>
      )}

      {/* Personal collect */}
      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">개인화 수집</h3>
            <p className="text-sm text-slate-500 mt-1">온보딩(브랜드/키워드/카테고리) 기반 PERSONAL 수집을 즉시 실행합니다.</p>
          </div>
          <button
            onClick={handleRunPersonal}
            className="px-4 py-2 rounded-xl bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm flex items-center gap-2"
          >
            <Play size={16} />
            개인화 수집 실행
          </button>
        </div>
      </section>

      {/* Create custom collection */}
      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">맞춤 수집 추가</h3>
            <p className="text-sm text-slate-500 mt-1">키워드/소스를 지정해 CUSTOM 수집을 만들고, 실행 결과를 개인화 피드에 반영합니다.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-1">
            <label className="text-sm font-semibold text-slate-700">이름</label>
            <input
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              className="mt-2 w-full h-11 px-4 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30"
              placeholder="예: 장벽크림 모니터링"
            />
          </div>

          <div className="lg:col-span-1">
            <label className="text-sm font-semibold text-slate-700">키워드/쿼리 (최대 10개)</label>
            <textarea
              value={createQueries}
              onChange={(e) => setCreateQueries(e.target.value)}
              className="mt-2 w-full h-28 px-4 py-3 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30 resize-none"
              placeholder={'예: 장벽크림\n히알루론산\n피부장벽'}
            />
          </div>

          <div className="lg:col-span-1 space-y-3">
            <div>
              <label className="text-sm font-semibold text-slate-700">소스</label>
              <div className="mt-2 flex flex-wrap gap-2">
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcNews} onChange={(e) => setSrcNews(e.target.checked)} />
                  NAVER_NEWS
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcBlog} onChange={(e) => setSrcBlog(e.target.checked)} />
                  NAVER_BLOG
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcShop} onChange={(e) => setSrcShop(e.target.checked)} />
                  NAVER_SHOP
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcGoogle} onChange={(e) => setSrcGoogle(e.target.checked)} />
                  GOOGLE_CSE
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcKg} onChange={(e) => setSrcKg(e.target.checked)} />
                  GOOGLE_KG
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcYoutube} onChange={(e) => setSrcYoutube(e.target.checked)} />
                  YOUTUBE
                </label>
              </div>
            </div>

            <div>
              <label className="text-sm font-semibold text-slate-700">수집 목표 개수</label>
              <input
                type="number"
                value={createTarget}
                onChange={(e) => setCreateTarget(parseInt(e.target.value || '20', 10))}
                className="mt-2 w-full h-11 px-4 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30"
                min={1}
                max={200}
              />
              <div className="text-xs text-slate-500 mt-1">수집 결과는 중복 제거 후 최대 {createTarget}개 저장됩니다.</div>
            </div>

            <button
              onClick={handleCreate}
              className="w-full h-11 rounded-xl bg-[#0056b3] text-white text-sm font-semibold hover:bg-[#004085] flex items-center justify-center gap-2"
            >
              <Plus size={16} />
              맞춤 수집 추가
            </button>
          </div>
        </div>
      </section>

      {/* List collections */}
      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">내 맞춤 수집 목록</h3>
            <p className="text-sm text-slate-500 mt-1">활성화된 맞춤 수집은 매일 03:00에 서버에서 자동 실행됩니다.</p>
          </div>
          {onGoToTrends && (
            <button
              onClick={onGoToTrends}
              className="px-4 py-2 rounded-xl bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm"
            >
              트렌드로 이동
            </button>
          )}
        </div>

        {collections.length === 0 ? (
          <div className="text-sm text-slate-500">아직 맞춤 수집이 없습니다. 위에서 새로 추가하세요.</div>
        ) : (
          <div className="space-y-3">
            {collections.map((c) => {
              const badge = runStatusBadge(c.lastRun?.status || null);
              return (
                <div key={c.id} className="border border-slate-200 rounded-2xl p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="text-base font-bold text-[#1a1c1e]">{c.name}</div>
                        <span className={`text-xs font-bold px-2 py-1 rounded-full border ${badge.cls}`}>{badge.text}</span>
                        {c.enabled ? (
                          <span className="text-xs font-bold px-2 py-1 rounded-full border bg-green-50 text-green-700 border-green-200">활성</span>
                        ) : (
                          <span className="text-xs font-bold px-2 py-1 rounded-full border bg-slate-50 text-slate-600 border-slate-200">비활성</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        키워드: {Array.isArray(c.queries) ? c.queries.join(', ') : '—'}
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        소스: {Array.isArray(c.sources) ? c.sources.join(', ') : '—'} · 목표 {c.targetCount}개 · 저장 {c.itemsCount ?? 0}건
                      </div>
                      <div className="text-xs text-slate-400 mt-1">
                        마지막 실행: {formatDT(c.lastRun?.finishedAt || c.lastRun?.startedAt)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleToggleEnabled(c)}
                        className="px-3 h-10 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm"
                      >
                        {c.enabled ? '비활성' : '활성'}
                      </button>
                      <button
                        onClick={() => handleRun(c)}
                        className="px-3 h-10 rounded-xl bg-[#0056b3] text-white text-sm font-semibold hover:bg-[#004085] flex items-center gap-2"
                      >
                        <Play size={16} />
                        실행
                      </button>
                      <button
                        onClick={() => handleDelete(c)}
                        className="px-3 h-10 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm flex items-center gap-2"
                      >
                        <Trash2 size={16} />
                        삭제
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent runs */}
      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">최근 수집 실행</h3>
            <p className="text-sm text-slate-500 mt-1">GLOBAL은 전체 사용자 공통, PERSONAL/CUSTOM은 내 계정 기준으로 표시됩니다.</p>
          </div>
        </div>

        {runs.length === 0 ? (
          <div className="text-sm text-slate-500">표시할 실행 이력이 없습니다.</div>
        ) : (
          <div className="space-y-2">
            {runs.map((r) => {
              const badge = runStatusBadge(r.status);
              const Icon = r.status === 'SUCCEEDED' ? CheckCircle2 : r.status === 'FAILED' ? XCircle : Clock3;
              return (
                <div key={r.id} className="flex items-center justify-between gap-3 border border-slate-200 rounded-2xl p-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600">
                      <Icon size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#1a1c1e] truncate">
                        {r.type}
                        {r.collection?.name ? ` · ${r.collection.name}` : ''}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {formatDT(r.startedAt)} → {formatDT(r.finishedAt)}
                      </div>
                    </div>
                  </div>
                  <span className={`text-xs font-bold px-2 py-1 rounded-full border ${badge.cls}`}>{badge.text}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Admin (optional) */}
      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e] flex items-center gap-2">
              <KeyRound size={18} />
              관리자 수집 (옵션)
            </h3>
            <p className="text-sm text-slate-500 mt-1">OPS_ADMIN_TOKEN이 있는 경우, GLOBAL/CUSTOM(전체)을 수동 실행할 수 있습니다.</p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="lg:col-span-2">
            <label className="text-sm font-semibold text-slate-700">OPS_ADMIN_TOKEN</label>
            <input
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
              className="mt-2 w-full h-11 px-4 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30"
              placeholder="x-admin-token 값"
              type="password"
            />
            <div className="text-xs text-slate-500 mt-1">토큰은 브라우저 localStorage에 저장됩니다(개발/로컬 환경용).</div>
          </div>
          <div className="flex flex-col gap-2 justify-end">
            <button
              onClick={() => handleAdminCollect('global')}
              className="w-full h-11 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm"
              disabled={adminBusy}
            >
              GLOBAL 수동 실행
            </button>
            <button
              onClick={() => handleAdminCollect('custom')}
              className="w-full h-11 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm"
              disabled={adminBusy}
            >
              CUSTOM(전체) 실행
            </button>
            <button
              onClick={handleSnapshotExport}
              className="w-full h-11 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm"
              disabled={adminBusy}
            >
              스냅샷 생성
            </button>
          </div>
        </div>

        {(snapshotError || snapshotResult) && (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-sm font-bold text-slate-800">스냅샷 결과</div>
            {snapshotError ? (
              <div className="mt-2 text-sm text-red-700 whitespace-pre-wrap">{snapshotError}</div>
            ) : (
              <div className="mt-2 text-sm text-slate-700 whitespace-pre-wrap">
                <div>
                  <span className="font-semibold">dir:</span> {snapshotResult?.snapshot?.dir || snapshotResult?.dir || '—'}
                </div>
                {snapshotResult?.snapshot?.counts || snapshotResult?.counts ? (
                  <div className="mt-1">
                    <span className="font-semibold">counts:</span>{' '}
                    {JSON.stringify(snapshotResult?.snapshot?.counts || snapshotResult?.counts)}
                  </div>
                ) : null}
                <div className="mt-2 text-xs text-slate-500">
                  snapshots/&lt;timestamp&gt;/ 아래에 CSV가 누적 저장됩니다.
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
