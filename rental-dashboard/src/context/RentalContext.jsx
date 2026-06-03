import { createContext, useContext, useState, useEffect, useCallback } from 'react';

const RentalContext = createContext(null);
const API = '/api';

async function apiFetch(path, opts = {}) {
  const res = await fetch(API + path, {
    headers: { 'Content-Type': 'application/json', ...opts.headers },
    ...opts,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export function getRentalItems(r) {
  return [
    r.item1 && { name: r.item1, code: r.itemCode1, slot: 1 },
    r.item2 && { name: r.item2, code: r.itemCode2, slot: 2 },
    r.item3 && { name: r.item3, code: r.itemCode3, slot: 3 },
    r.item4 && { name: r.item4, code: r.itemCode4, slot: 4 },
  ].filter(Boolean);
}

export function RentalProvider({ children }) {
  const [rentals, setRentals] = useState([]);
  const [pendingRentals, setPendingRentals] = useState([]);
  const [rejectedLog, setRejectedLog] = useState([]);
  const [lateList, setLateList] = useState([]);
  const [autoApprove, setAutoApprove] = useState(false);
  const [items, setItems] = useState({});
  const [managers, setManagers] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [useApi, setUseApi] = useState(true);

  const loadFromApi = useCallback(async () => {
    try {
      const [r, i, m, p, ll, rej, s] = await Promise.all([
        apiFetch('/rentals'),
        apiFetch('/items'),
        apiFetch('/managers'),
        apiFetch('/pending'),
        apiFetch('/late-list'),
        apiFetch('/rejected'),
        apiFetch('/settings'),
      ]);
      setRentals(r);
      setItems(i);
      setManagers(m);
      setPendingRentals(p);
      setLateList(ll);
      setRejectedLog(rej);
      setAutoApprove(s.auto_approve ?? false);
      setUseApi(true);
    } catch (e) {
      console.warn('API 연결 실패:', e.message);
      setUseApi(false);
    }
    setLoaded(true);
  }, []);

  useEffect(() => { loadFromApi(); }, [loadFromApi]);

  // 1분마다 마감 초과 항목 X 동기화
  useEffect(() => {
    const sync = async () => {
      try {
        const res = await fetch('/api/rentals/sync-overdue', { method: 'POST' });
        if (res.ok) {
          const { updated } = await res.json();
          if (updated > 0) loadFromApi();
        }
      } catch (_) {}
    };
    sync();
    const id = setInterval(sync, 60_000);
    return () => clearInterval(id);
  }, [loadFromApi]);

  // 승인: pending → Excel
  async function approvePending(pendingId, approvalData) {
    await apiFetch(`/pending/${pendingId}/approve`, {
      method: 'POST',
      body: JSON.stringify(approvalData),
    });
    await loadFromApi();
  }

  // 거절: pending에서 제거
  async function toggleAutoApprove(value) {
    await apiFetch('/settings', { method: 'PUT', body: JSON.stringify({ auto_approve: value }) });
    setAutoApprove(value);
  }

  async function rejectPending(pendingId, reason = '') {
    await apiFetch(`/pending/${pendingId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    await loadFromApi();
  }

  // Excel 대여 상태 업데이트 (반납 처리 등)
  async function updateRentalStatus(id, status, notes) {
    await apiFetch(`/rentals/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, notes }),
    });
    await loadFromApi();
  }

  async function restoreRental(id) {
    const res = await apiFetch(`/rentals/${id}/restore`, { method: 'PATCH' });
    await loadFromApi();
    return res;
  }

  async function updateRentalCodes(id, fields) {
    await apiFetch(`/rentals/${id}/codes`, {
      method: 'PATCH',
      body: JSON.stringify(fields),
    });
    await loadFromApi();
  }

  const stats = {
    total:      rentals.length,
    returned:   rentals.filter(r => r.status === 'O' || r.status === '△').length,
    unreturned: rentals.filter(r => r.status === 'X').length,
    lost:       0, // 엑셀에 분실 기록 없음
    pending:    pendingRentals.length,
    active:     rentals.filter(r => !r.status).length,
  };

  return (
    <RentalContext.Provider value={{
      rentals, pendingRentals, rejectedLog, lateList, items, managers, loaded, useApi, stats,
      autoApprove, toggleAutoApprove,
      loadFromApi, approvePending, rejectPending,
      updateRentalStatus, updateRentalCodes, restoreRental,
    }}>
      {children}
    </RentalContext.Provider>
  );
}

export function useRental() {
  return useContext(RentalContext);
}
