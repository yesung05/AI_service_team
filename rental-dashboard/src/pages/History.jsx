import { useState, useMemo } from 'react';
import { Search, Download } from 'lucide-react';
import { useRental, getRentalItems } from '../context/RentalContext';
import StatusBadge from '../components/StatusBadge';

function exportCSV(rentals) {
  const headers = ['신청번호','날짜','학부','학과','학번','이름','연락처','품목1','물품번호1','품목2','물품번호2','품목3','물품번호3','품목4','물품번호4','책임자','반납현황','비고'];
  const rows = rentals.map(r => [
    r.id, r.date, r.college, r.department, r.studentId, r.name, r.phone,
    r.item1, r.itemCode1, r.item2, r.itemCode2, r.item3, r.itemCode3, r.item4, r.itemCode4,
    r.manager, r.status, r.notes,
  ]);
  const csv = [headers, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = '대여이력.csv'; a.click();
}

export default function History() {
  const { rentals } = useRental();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('전체');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;

  const filtered = useMemo(() => {
    return rentals.filter(r => {
      const allItems = [r.item1, r.item2, r.item3, r.item4].filter(Boolean).join(' ');
      const matchSearch = !search || [r.name, r.studentId, r.department, allItems]
        .some(v => String(v || '').toLowerCase().includes(search.toLowerCase()));
      const matchStatus = statusFilter === '전체' ||
        (statusFilter === '반납완료' && r.status === 'O') ||
        (statusFilter === '미반납'   && r.status === 'X') ||
        (statusFilter === '대기중'   && (!r.status || r.status === '')) ||
        (statusFilter === '거절'     && r.status === '거절');
      const matchFrom = !dateFrom || r.date >= dateFrom;
      const matchTo   = !dateTo   || r.date <= dateTo;
      return matchSearch && matchStatus && matchFrom && matchTo;
    });
  }, [rentals, search, statusFilter, dateFrom, dateTo]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">대여 이력</h2>
          <p className="text-sm text-gray-500 mt-0.5">전체 {rentals.length}건 · 필터 {filtered.length}건</p>
        </div>
        <button onClick={() => exportCSV(filtered)}
          className="flex items-center gap-2 px-3 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50">
          <Download size={15} /> CSV 내보내기
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }}
            placeholder="이름, 학번, 물품명 검색..."
            className="w-full pl-9 pr-4 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
          {['전체','반납완료','미반납','대기중','거절'].map(s => <option key={s}>{s}</option>)}
        </select>
        <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
        <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
        <table className="w-full text-sm min-w-[800px]">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              <th className="text-left px-4 py-3 font-semibold text-gray-700 w-10">#</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">날짜</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">신청자</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">학과</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">신청 물품</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">담당자</th>
              <th className="text-center px-4 py-3 font-semibold text-gray-700">상태</th>
              <th className="text-left px-4 py-3 font-semibold text-gray-700">비고</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {paged.map(r => {
              const its = getRentalItems(r);
              return (
                <tr key={r.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-gray-400 text-xs">{r.id}</td>
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap text-xs">{r.date}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-900">{r.name}</div>
                    <div className="text-xs text-gray-400">{r.studentId}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{r.department}</td>
                  <td className="px-4 py-3">
                    <div className="space-y-0.5">
                      {its.map(it => (
                        <div key={it.slot} className="flex items-center gap-1.5 text-xs">
                          <span className="text-gray-700">{it.name}</span>
                          {it.code && <span className="font-mono text-gray-400 bg-gray-100 px-1 rounded">{it.code}</span>}
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-600 text-xs">{r.manager}</td>
                  <td className="px-4 py-3 text-center"><StatusBadge status={r.status} /></td>
                  <td className="px-4 py-3 text-gray-400 text-xs max-w-[140px] truncate">{r.notes}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {paged.length === 0 && <div className="text-center py-10 text-gray-400 text-sm">결과 없음</div>}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-1">
          <button disabled={page === 1} onClick={() => setPage(p => p - 1)}
            className="px-3 py-1.5 rounded-lg text-sm border border-gray-300 disabled:opacity-40 hover:bg-gray-50">이전</button>
          {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
            const p = Math.max(1, Math.min(page - 3, totalPages - 6)) + i;
            return (
              <button key={p} onClick={() => setPage(p)}
                className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${p === page ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 hover:bg-gray-50'}`}>
                {p}
              </button>
            );
          })}
          <button disabled={page === totalPages} onClick={() => setPage(p => p + 1)}
            className="px-3 py-1.5 rounded-lg text-sm border border-gray-300 disabled:opacity-40 hover:bg-gray-50">다음</button>
        </div>
      )}
    </div>
  );
}
