import { useState, useMemo } from 'react';
import { Search, Package, CheckCircle, AlertCircle } from 'lucide-react';
import { useRental } from '../context/RentalContext';

const STATUS_LABEL = { 'O': '정상 반납', '△': '지각 반납', 'X': '미반납' };

function getRentedCodes(rentals) {
  const out = new Set();
  for (const r of rentals) {
    // O(정상반납) · △(지각반납) 은 반납 완료 → 제외
    if (r.status === 'O' || r.status === '△') continue;
    // 빈 status(대여중) · X(미반납) 은 아직 대여 중 → 포함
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
  const [search, setSearch] = useState('');
  const [showFilter, setShowFilter] = useState('all');

  const rentedCodes = useMemo(() => getRentedCodes(rentals), [rentals]);

  const categories = useMemo(() =>
    Object.entries(items).map(([name, codes]) => {
      const enriched = codes.map(code => ({
        code,
        rented: rentedCodes.has(code),
        lastRenter: getLastRenter(code, rentals),
      }));
      return { name, codes: enriched, total: codes.length, available: enriched.filter(c => !c.rented).length };
    }),
  [items, rentals, rentedCodes]);

  const filtered = useMemo(() =>
    categories.map(cat => ({
      ...cat,
      codes: cat.codes.filter(c => {
        const matchSearch = !search || c.code.toLowerCase().includes(search.toLowerCase());
        const matchFilter = showFilter === 'all'
          || (showFilter === 'available' && !c.rented)
          || (showFilter === 'rented'    &&  c.rented);
        return matchSearch && matchFilter;
      }),
    })).filter(cat => cat.codes.length > 0 || !search),
  [categories, search, showFilter]);

  const totalAll = categories.reduce((s, c) => s + c.total, 0);
  const availAll = categories.reduce((s, c) => s + c.available, 0);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">재고 관리</h2>
        <p className="text-sm text-gray-500 mt-0.5">카테고리별 물품 재고 현황</p>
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

      {/* 검색 + 필터 */}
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
      </div>

      {/* 카드 그리드 — 고정 크기, 코드 목록만 내부 스크롤 */}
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
  const { name, codes, total, available } = cat;
  const pct = total > 0 ? Math.round((available / total) * 100) : 0;

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col h-64">
      {/* 헤더 — 고정 */}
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

      {/* 진행 바 — 고정 */}
      <div className="h-1 bg-gray-100 shrink-0">
        <div className="h-full bg-emerald-400 transition-all duration-300"
          style={{ width: `${pct}%` }} />
      </div>

      {/* 코드 목록 — 스크롤 */}
      <div className="flex-1 overflow-y-auto px-4 py-3 min-h-0">
        {codes.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-4">표시할 항목 없음</p>
        ) : (
          <div className="flex flex-wrap gap-1.5 content-start">
            {codes.map(item => <CodeChip key={item.code} {...item} />)}
          </div>
        )}
      </div>

      {/* 푸터 요약 — 고정 */}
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

function CodeChip({ code, rented, lastRenter }) {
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

  return (
    <>
      <div
        className={`
          inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-mono font-medium
          border cursor-default transition-colors
          ${rented
            ? 'bg-amber-50 text-amber-700 border-amber-200'
            : 'bg-emerald-50 text-emerald-700 border-emerald-200'}
        `}
        onMouseEnter={handleEnter}
        onMouseLeave={() => setTooltip(null)}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${rented ? 'bg-amber-400' : 'bg-emerald-400'}`} />
        {code}
      </div>

      {tooltip && lastRenter && (
        <div
          className="fixed z-[9999] w-48 bg-gray-900 text-white text-xs rounded-xl px-3 py-2.5 shadow-xl pointer-events-none"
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
          <div className={`absolute left-1/2 -translate-x-1/2 border-4 border-transparent ${
            tooltip.dir === 'top' ? 'top-full border-t-gray-900' : 'bottom-full border-b-gray-900'
          }`} />
        </div>
      )}
    </>
  );
}
