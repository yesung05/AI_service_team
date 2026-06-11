import { useState, useMemo, useEffect } from 'react';
import {
  Search, Package, CheckCircle, AlertCircle, Star, BarChart2,
  Plus, X, Trash2, Loader2,
} from 'lucide-react';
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

// ── AddItemModal ────────────────────────────────────────────────────────────
// 기존 코드들에서 prefix-NNN 패턴의 최대 번호 추출 → 다음 시작 번호 반환
function getNextStartNum(prefix, existingCodes) {
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`, 'i');
  let max = 0;
  for (const c of existingCodes) {
    const m = c.match(re);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

function generateCodes(prefix, count, startNum, padLen) {
  return Array.from({ length: count }, (_, i) =>
    `${prefix}-${String(startNum + i).padStart(padLen, '0')}`
  );
}

function AddItemModal({ categories, itemsMap, onClose, onSuccess }) {
  const [catMode,  setCatMode]  = useState(categories.length > 0 ? 'existing' : 'new');
  const [selCat,   setSelCat]   = useState(categories[0] ?? '');
  const [newCat,   setNewCat]   = useState('');
  const [prefix,   setPrefix]   = useState('');
  const [count,    setCount]    = useState(1);
  const [startNum, setStartNum] = useState(1);
  const [padLen,   setPadLen]   = useState(3);   // 자릿수 (001, 01, 1 ...)
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState('');

  const category    = catMode === 'new' ? newCat.trim() : selCat;
  const existingCodes = (catMode === 'existing' && itemsMap[selCat]) ? itemsMap[selCat] : [];

  // 카테고리/접두사 바뀌면 시작 번호 자동 감지
  useEffect(() => {
    if (prefix.trim()) {
      setStartNum(getNextStartNum(prefix.trim(), existingCodes));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selCat, prefix]);

  const preview = useMemo(() => {
    if (!prefix.trim() || count < 1) return [];
    return generateCodes(prefix.trim(), Math.min(count, 50), startNum, padLen);
  }, [prefix, count, startNum, padLen]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!category)       { setError('카테고리를 입력하세요.'); return; }
    if (!prefix.trim())  { setError('코드 접두사를 입력하세요.'); return; }
    if (count < 1)       { setError('개수는 1 이상이어야 합니다.'); return; }

    const codes = generateCodes(prefix.trim(), count, startNum, padLen);
    setLoading(true);
    let lastErr = '';
    for (const code of codes) {
      try {
        const res = await fetch(`${API}/api/items/add-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ category, code }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          lastErr = d.detail || `오류 (${res.status})`;
        }
      } catch {
        lastErr = '서버 연결 실패';
      }
    }
    setLoading(false);
    if (lastErr) { setError(lastErr); return; }
    onSuccess();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col">
        {/* 헤더 */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 shrink-0">
          <div className="flex items-center gap-2">
            <Plus size={16} className="text-blue-600" />
            <h3 className="font-bold text-gray-900">물품 추가</h3>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-gray-100 rounded-lg">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-5 py-5 space-y-4 overflow-y-auto flex-1">
          {/* 카테고리 */}
          <div>
            <label className="text-xs font-semibold text-gray-700 mb-2 block">카테고리</label>
            <div className="flex gap-2 mb-2">
              {categories.length > 0 && (
                <button type="button" onClick={() => setCatMode('existing')}
                  className={`flex-1 py-1.5 rounded-lg text-sm border transition-colors ${catMode === 'existing' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}>
                  기존 카테고리
                </button>
              )}
              <button type="button" onClick={() => setCatMode('new')}
                className={`flex-1 py-1.5 rounded-lg text-sm border transition-colors ${catMode === 'new' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}>
                새 카테고리
              </button>
            </div>
            {catMode === 'existing' ? (
              <select value={selCat} onChange={e => setSelCat(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            ) : (
              <input value={newCat} onChange={e => setNewCat(e.target.value)}
                placeholder="새 카테고리 이름 (예: 보조배터리)"
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
            )}
          </div>

          {/* 코드 접두사 + 개수 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-700 mb-1.5 block">코드 접두사</label>
              <input
                value={prefix}
                onChange={e => setPrefix(e.target.value)}
                placeholder="예: BAT, USB, TEN"
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-700 mb-1.5 block">개수</label>
              <input
                type="number" min={1} max={999}
                value={count}
                onChange={e => setCount(Math.max(1, Math.min(999, Number(e.target.value))))}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* 시작 번호 + 자릿수 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-700 mb-1.5 block">
                시작 번호
                {existingCodes.length > 0 && prefix.trim() && (
                  <span className="ml-1.5 font-normal text-blue-500">자동 감지됨</span>
                )}
              </label>
              <input
                type="number" min={1}
                value={startNum}
                onChange={e => setStartNum(Math.max(1, Number(e.target.value)))}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-700 mb-1.5 block">번호 자릿수</label>
              <select value={padLen} onChange={e => setPadLen(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value={1}>1자리 (1, 2, 3…)</option>
                <option value={2}>2자리 (01, 02…)</option>
                <option value={3}>3자리 (001, 002…)</option>
                <option value={4}>4자리 (0001…)</option>
              </select>
            </div>
          </div>

          {/* 미리보기 */}
          {preview.length > 0 && (
            <div className="bg-gray-50 rounded-xl p-3 border border-gray-200">
              <p className="text-xs font-semibold text-gray-500 mb-2">
                생성될 코드 미리보기 ({count}개)
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {preview.map(c => (
                  <span key={c}
                    className="px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded text-xs font-mono">
                    {c}
                  </span>
                ))}
                {count > 50 && (
                  <span className="px-2 py-0.5 text-gray-400 text-xs">
                    … 외 {count - 50}개
                  </span>
                )}
              </div>
            </div>
          )}

          {error && (
            <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
          )}

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose}
              className="flex-1 py-2 rounded-xl text-sm font-semibold bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors">
              취소
            </button>
            <button type="submit" disabled={loading || !prefix.trim()}
              className="flex-1 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
              {loading ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              {count}개 추가
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Inventory ───────────────────────────────────────────────────────────────
export default function Inventory() {
  const { items, rentals, loadFromApi } = useRental();
  const [search,     setSearch]     = useState('');
  const [showFilter, setShowFilter] = useState('all');
  const [sortBy,     setSortBy]     = useState('code');
  const [codeStats,  setCodeStats]  = useState({});
  const [addOpen,    setAddOpen]    = useState(false);

  useEffect(() => {
    fetch(`${API}/api/item-code-stats`)
      .then(r => r.json())
      .then(setCodeStats)
      .catch(() => {});
  }, [rentals]);

  const rentedCodes = useMemo(() => getRentedCodes(rentals), [rentals]);

  const categories = useMemo(() =>
    Object.entries(items).map(([name, codes]) => {
      const enriched = codes.map(code => ({
        code,
        rented:     rentedCodes.has(code),
        count:      codeStats[code] ?? 0,
        lastRenter: getLastRenter(code, rentals),
      }));
      const available = enriched.filter(c => !c.rented);
      const recommended = available.length > 0
        ? available.reduce((a, b) => a.count <= b.count ? a : b).code
        : null;
      return { name, codes: enriched, total: codes.length, available: available.length, recommended };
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

  async function handleDeleteCode(category, code) {
    if (!window.confirm(`'${category}' 카테고리의 코드 '${code}'를 삭제할까요?`)) return;
    try {
      const res = await fetch(`${API}/api/items/remove-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, code }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d.detail || '삭제 실패');
        return;
      }
      await loadFromApi();
    } catch {
      alert('서버 연결 실패');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">재고 관리</h2>
          <p className="text-sm text-gray-500 mt-0.5">카테고리별 물품 재고 현황 · 코드별 대여 횟수</p>
        </div>
        <button
          onClick={() => setAddOpen(true)}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 transition-colors"
        >
          <Plus size={15} />
          물품 추가
        </button>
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
          {filtered.map(cat => (
            <CategoryCard
              key={cat.name}
              cat={cat}
              onAddCode={() => setAddOpen(true)}
              onDeleteCode={handleDeleteCode}
            />
          ))}
        </div>
      )}

      {addOpen && (
        <AddItemModal
          categories={Object.keys(items)}
          itemsMap={items}
          onClose={() => setAddOpen(false)}
          onSuccess={async () => {
            setAddOpen(false);
            await loadFromApi();
          }}
        />
      )}
    </div>
  );
}

// ── CategoryCard ─────────────────────────────────────────────────────────────
function CategoryCard({ cat, onDeleteCode }) {
  const { name, codes, total, available, recommended } = cat;
  const pct      = total > 0 ? Math.round((available / total) * 100) : 0;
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
                onDelete={() => onDeleteCode(name, item.code)}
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

// ── CodeChip ─────────────────────────────────────────────────────────────────
function CodeChip({ code, rented, count, lastRenter, isRecommended, maxCount, onDelete }) {
  const [tooltip, setTooltip] = useState(null);
  const [hover,   setHover]   = useState(false);

  function handleEnter(e) {
    setHover(true);
    if (!lastRenter) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const above = rect.top > 180;
    setTooltip({
      x: rect.left + rect.width / 2,
      y: above ? rect.top : rect.bottom,
      dir: above ? 'top' : 'bottom',
    });
  }

  function handleLeave() {
    setHover(false);
    setTooltip(null);
  }

  const barPct = maxCount > 0 ? Math.round((count / maxCount) * 100) : 0;

  return (
    <>
      <div
        className={`
          relative inline-flex flex-col px-2 py-1.5 rounded-lg text-xs font-mono font-medium
          border cursor-default transition-colors min-w-[72px]
          ${isRecommended
            ? 'bg-blue-50 text-blue-700 border-blue-400 ring-1 ring-blue-300'
            : rented
              ? 'bg-amber-50 text-amber-700 border-amber-200'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200'}
        `}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
      >
        {/* 삭제 버튼 — hover 시만 표시 */}
        {hover && !rented && (
          <button
            onClick={e => { e.stopPropagation(); onDelete(); }}
            title="코드 삭제"
            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-red-500 text-white flex items-center justify-center hover:bg-red-600 z-10"
          >
            <X size={9} />
          </button>
        )}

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
