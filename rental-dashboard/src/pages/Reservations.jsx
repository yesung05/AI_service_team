import { useState, useEffect, useCallback } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, Trash2, RefreshCw } from 'lucide-react';

function toDateStr(d) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

const KO_WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

export default function Reservations() {
  const [date, setDate] = useState(toDateStr(new Date()));
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const fetchSlots = useCallback(async (d) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/reservations/slots?date=${d}`);
      const data = await res.json();
      setSlots(data);
    } catch {
      setSlots([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSlots(date);
  }, [date, fetchSlots]);

  async function handleDelete(slot_id) {
    if (!window.confirm('이 예약을 취소하시겠습니까?')) return;
    setDeletingId(slot_id);
    try {
      await fetch(`/api/reservations/${slot_id}`, { method: 'DELETE' });
      await fetchSlots(date);
    } catch {
      alert('삭제 중 오류가 발생했습니다.');
    } finally {
      setDeletingId(null);
    }
  }

  const dateObj = new Date(date + 'T00:00:00');
  const weekday = KO_WEEKDAY[dateObj.getDay()];

  const totalCount = slots.filter(s => !s.available).length;

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      {/* 헤더 */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CalendarClock size={20} className="text-blue-600" />
          <h1 className="text-lg font-bold text-gray-900">방문 예약</h1>
        </div>
        <button
          onClick={() => fetchSlots(date)}
          className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"
          title="새로 고침"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {/* 날짜 선택기 */}
      <div className="bg-white rounded-2xl border border-gray-200 px-5 py-4">
        <div className="flex items-center justify-between gap-4">
          <button
            onClick={() => setDate(toDateStr(addDays(dateObj, -1)))}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-600"
          >
            <ChevronLeft size={18} />
          </button>

          <div className="flex items-center gap-3">
            <input
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              className="text-sm border border-gray-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <span className="text-sm font-semibold text-gray-700">
              ({weekday}요일)
            </span>
          </div>

          <button
            onClick={() => setDate(toDateStr(addDays(dateObj, 1)))}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-600"
          >
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="mt-3 flex justify-center gap-2">
          <button
            onClick={() => setDate(toDateStr(new Date()))}
            className="text-xs px-3 py-1 rounded-full bg-blue-50 text-blue-700 font-medium hover:bg-blue-100"
          >
            오늘
          </button>
          <span className="text-xs text-gray-500 self-center">
            예약 {totalCount}건
          </span>
        </div>
      </div>

      {/* 슬롯 목록 */}
      <div className="space-y-2">
        {loading ? (
          <div className="text-center py-10 text-sm text-gray-400">불러오는 중...</div>
        ) : slots.length === 0 ? (
          <div className="text-center py-10 text-sm text-gray-400">
            예약 설정에서 운영 시간을 확인하세요.
          </div>
        ) : (
          slots.map(slot => (
            <SlotRow
              key={slot.hour}
              slot={slot}
              onDelete={handleDelete}
              deleting={deletingId === slot.reservation?.slot_id}
            />
          ))
        )}
      </div>
    </div>
  );
}

function SlotRow({ slot, onDelete, deleting }) {
  const label = `${String(slot.hour).padStart(2, '0')}:00`;
  const endLabel = `${String(slot.hour + 1).padStart(2, '0')}:00`;

  if (slot.available) {
    return (
      <div className="flex items-center gap-4 bg-white rounded-2xl border border-gray-200 px-5 py-3">
        <span className="text-sm font-mono text-gray-500 w-24 shrink-0">
          {label} ~ {endLabel}
        </span>
        <span className="text-sm text-gray-400">빈 슬롯</span>
      </div>
    );
  }

  const r = slot.reservation;
  return (
    <div className="flex items-center gap-4 bg-blue-50 border border-blue-200 rounded-2xl px-5 py-3">
      <span className="text-sm font-mono text-blue-700 font-semibold w-24 shrink-0">
        {label} ~ {endLabel}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-semibold text-gray-900">{r.name}</span>
          {r.student_id && (
            <span className="text-xs text-gray-500">{r.student_id}</span>
          )}
          {r.department && (
            <span className="text-xs bg-white border border-blue-200 text-blue-700 px-2 py-0.5 rounded-full">
              {r.department}
            </span>
          )}
        </div>
        {r.email && (
          <p className="text-xs text-gray-500 mt-0.5">{r.email}</p>
        )}
      </div>
      <button
        onClick={() => onDelete(r.slot_id)}
        disabled={deleting}
        className="p-1.5 rounded-lg text-red-400 hover:bg-red-100 hover:text-red-600 transition-colors disabled:opacity-40"
        title="예약 취소"
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}
