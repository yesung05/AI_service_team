import { useState, useMemo, useEffect } from 'react';
import { Search, Package, CheckCircle, AlertCircle, Star, BarChart2 } from 'lucide-react';
import { useRental } from '../context/RentalContext';

const API = 'http://localhost:8000';
const STATUS_LABEL = { 'O': '정상 반납', '△': '지각 반납', 'X': '미반납' };

function getRentedCodes(rentals) {
  const out = new Set();
  for (const r of rentals) {
    if (r.status === 'O' || r.status === '△') continue;
    [r.itemCode1, r.itemCode2, r.itemCode3, r.itemCode4].filter(Boolean).forEach(c => out.add(c));
  }
  return out;
}

function getLastRenter(code, rentals) {
  return rentals.filter(r =>
    [r.itemCode1, r.itemCode2, r.itemCode3, r.itemCode4].includes(code)
  ).at(-1) ?? null;
}

export default function Inventory() {
  const { items, rentals } = useRental();
  const [search, setSearch]         = useState('');
  const [showFilter, setShowFilter] = useState('all');
  const [sortBy, setSortBy]         = useState('code');      // 'code' | 'count_asc' | 'count_desc'
  const [codeStats, setCodeStats]   = useState({});          // { code: count }

  useEffect(() => {
    fetch(`${API}/api/item-code-stats`)
      .then(r => r.json())
      .then(setCodeStats)
      .catch(() => {});
  }, [rentals]);   // rentals 바뀌면 재집계

  const rentedCodes = useMemo(() => getRentedCodes(rentals), [rentals]);

  const categories = useMemo(() =>
    Object.entries(items).map(([name, codes]) => {
      const enriched = codes.map(code => ({
        code,
        rented:     rentedCodes.has(code),
        count:      codeStats[code] ?? 0,
        lastRenter: getLastRenter(code, rentals),
      }));

      // 추천 코드 = 대여 가능 + 누적 횟수 최소
      const available = enriched.filter(c => !c.rented);
      const recommended = available.length > 0
        ? available.reduce((a, b) => a.count <= b.count ? a : b).code
        : null;

      return {
        name,
        codes: enriched,
        total: codes.length,
        available: available.length,
        recommended,
      };
    }),
  [items, rentals, rentedCodes, codeStats]);

  const filtered = useMemo(() =>
    categories.map(cat => {
      let codes = cat.codes.filter(c => {
        const matchSearch = !search || c.code.toLowerCase().includes(search.toLowerCase());
        const matchFilter = showFilter === 'all'
          || (showFilter === 'available' && !c.rented)
          || (showFilter === 'rented'    &&  c.rented);
        return matchSearch && matchFilter;
      });

      if (sortBy === 'count_asc')  codes = [...codes].sort((a, b) => a.count - b.count);
      if (sortBy === 'count_desc') codes = [...codes].sort((a, b) => b.count - a.count);

      return { ...cat, codes };
    }).filter(cat => cat.codes.length > 0 || !search),
  [categories, search, showFilter, sortBy]);

  const totalAll = categories.reduce((s, c) => s + c.total, 0);
  const availAll = categories.reduce((s, c) => s + c.available, 0);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">재고 관리</h2>
        <p className="text-sm text-gray-500 mt-0.5">카테고리별 물품 재고 현황 · 코드별 대여 횟수</p>
      </div>

      {/* 요약 */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: '전체 물품', value: totalAll,            color: 'text-gray-900' },
          { label: '대여 가능', value: availAll,            color: 'text-emerald-600' },
          { label: '대여 중',   value: totalAll - availAll, color: 'text-amber-600' },
        ].map(s => (
          <div key={s.label} className="bg-white rounded-xl border border-gray-200 p-4 text-center">
            <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
            <p className="text-xs text-gray-500 mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      {/* 검색 + 필터 + 정렬 */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="물품 코드 검색..."
            className="w-full pl-9 pr-4 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <div className="flex gap-1 bg-gray-100 p-1 rounded-lg">
          {[['all','전체'],['available','대여 가능'],['rented','대여 중']].map(([key, label]) => (
            <button key={key} onClick={() => setShowFilter(key)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${showFilter === key ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg">
          <BarChart2 size={13} className="text-gray-400 ml-1.5" />
          {[['code','코드순'],['count_asc','적게↑'],['count_desc','많이↓']].map(([key, label]) => (
            <button key={key} onClick={() => setSortBy(key)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${sortBy === key ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 카드 그리드 */}
      {Object.keys(items).length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <Package size={40} className="mx-auto mb-2 opacity-30" />
          <p className="text-sm">재고 정보를 불러오는 중입니다</p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map(cat => <CategoryCard key={cat.name} cat={cat} />)}
        </div>
      )}
    </div>
  );
}

function CategoryCard({ cat }) {
  const { name, codes, total, available, recommended } = cat;
  const pct     = total > 0 ? Math.round((available / total) * 100) : 0;
  const maxCount = Math.max(...codes.map(c => c.count), 1);

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col h-72">
      {/* 헤더 */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 shrink-0">
        <div className="flex items-center gap-2">
          <Package size={14} className="text-gray-400" />
          <span className="font-semibold text-gray-800 text-sm">{name}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-400">{available}/{total}</span>
          <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
            available > 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-500'
          }`}>
            {available > 0 ? `${available}개 가능` : '재고 없음'}
          </span>
        </div>
      </div>

      {/* 진행 바 */}
      <div className="h-1 bg-gray-100 shrink-0">
        <div className="h-full bg-emerald-400 transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>

      {/* 추천 코드 배너 */}
      {recommended && (
        <div className="flex items-center gap-2 px-4 py-2 bg-blue-50 border-b border-blue-100 shrink-0">
          <Star size={12} className="text-blue-500 shrink-0" />
          <span className="text-xs text-blue-700">
            추천 코드 <span className="font-mono font-bold">{recommended}</span>
            <span className="text-blue-400 ml-1">
              (누적 {codes.find(c => c.code === recommended)?.count ?? 0}회)
            </span>
          </span>
        </div>
      )}

      {/* 코드 목록 */}
      <div className="flex-1 overflow-y-auto px-4 py-3 min-h-0">
        {codes.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-4">표시할 항목 없음</p>
        ) : (
          <div className="flex flex-wrap gap-1.5 content-start">
            {codes.map(item => (
              <CodeChip
                key={item.code}
                {...item}
                isRecommended={item.code === recommended}
                maxCount={maxCount}
              />
            ))}
          </div>
        )}
      </div>

      {/* 푸터 */}
      <div className="px-4 py-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-400 shrink-0">
        <span className="flex items-center gap-1">
          <CheckCircle size={11} className="text-emerald-500" /> 가능 {available}개
        </span>
        <span className="flex items-center gap-1">
          <AlertCircle size={11} className="text-amber-400" /> 대여중 {total - available}개
        </span>
      </div>
    </div>
  );
}

function CodeChip({ code, rented, count, lastRenter, isRecommended, maxCount }) {
  const [tooltip, setTooltip] = useState(null);

  function handleEnter(e) {
    if (!lastRenter) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const above = rect.top > 180;
    setTooltip({
      x: rect.left + rect.width / 2,
      y: above ? rect.top : rect.bottom,
      dir: above ? 'top' : 'bottom',
    });
  }

  const barPct = maxCount > 0 ? Math.round((count / maxCount) * 100) : 0;

  return (
    <>
      <div
        className={`
          inline-flex flex-col px-2 py-1.5 rounded-lg text-xs font-mono font-medium
          border cursor-default transition-colors min-w-[72px]
          ${isRecommended
            ? 'bg-blue-50 text-blue-700 border-blue-400 ring-1 ring-blue-300'
            : rented
              ? 'bg-amber-50 text-amber-700 border-amber-200'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200'}
        `}
        onMouseEnter={handleEnter}
        onMouseLeave={() => setTooltip(null)}
      >
        <div className="flex items-center gap-1">
          {isRecommended
            ? <Star size={10} className="text-blue-500 shrink-0" />
            : <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${rented ? 'bg-amber-400' : 'bg-emerald-400'}`} />
          }
          <span className="truncate">{code}</span>
        </div>
        {/* 대여 횟수 바 */}
        <div className="mt-1.5 space-y-0.5">
          <div className="h-1 bg-black/10 rounded-full overflow-hidden w-full">
            <div
              className={`h-full rounded-full transition-all ${
                isRecommended ? 'bg-blue-400' : rented ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
              style={{ width: `${barPct}%` }}
            />
          </div>
          <span className="text-[10px] opacity-60 font-sans">{count}회</span>
        </div>
      </div>

      {tooltip && lastRenter && (
        <div
          className="fixed z-[9999] w-52 bg-gray-900 text-white text-xs rounded-xl px-3 py-2.5 shadow-xl pointer-events-none"
          style={{
            left:      tooltip.x,
            top:       tooltip.y,
            transform: tooltip.dir === 'top'
              ? 'translate(-50%, calc(-100% - 6px))'
              : 'translate(-50%, 6px)',
          }}
        >
          <p className="font-semibold truncate">{lastRenter.name}</p>
          <p className="text-gray-300 mt-0.5 truncate">{lastRenter.studentId} · {lastRenter.date}</p>
          <p className={`mt-0.5 font-medium ${
            lastRenter.status === 'O'  ? 'text-emerald-400' :
            lastRenter.status === '△' ? 'text-amber-400'   :
            lastRenter.status === 'X'  ? 'text-red-400'    : 'text-blue-300'
          }`}>
            {STATUS_LABEL[lastRenter.status] ?? lastRenter.status ?? '대여중'}
          </p>
          <div className="mt-1.5 pt-1.5 border-t border-white/10 text-gray-400">
            누적 대여 <span className="text-white font-semibold">{count}회</span>
          </div>
          <div className={`absolute left-1/2 -translate-x-1/2 border-4 border-transparent ${
            tooltip.dir === 'top' ? 'top-full border-t-gray-900' : 'bottom-full border-b-gray-900'
          }`} />
        </div>
      )}
    </>
  );
}
