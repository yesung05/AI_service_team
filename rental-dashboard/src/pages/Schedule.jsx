import { useState, useEffect } from 'react';
import { Save, CheckCircle, RefreshCw } from 'lucide-react';
import { useRental } from '../context/RentalContext';

const DAYS = ['월', '화', '수', '목', '금', '토', '일'];

export default function Schedule() {
  const { managers } = useRental();
  const [schedule, setSchedule] = useState({});  // { 월: ['이름1'], 화: [...], ... }
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch('/api/schedule')
      .then(r => r.json())
      .then(data => { setSchedule(data); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  function toggle(manager, day) {
    setSchedule(prev => {
      const current = prev[day] ?? [];
      const next = current.includes(manager)
        ? current.filter(m => m !== manager)
        : [...current, manager];
      return { ...prev, [day]: next };
    });
  }

  async function handleSave() {
    setSaving(true);
    try {
      await fetch('/api/schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(schedule),
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (_) {}
    setSaving(false);
  }

  const today = ['일', '월', '화', '수', '목', '금', '토'][new Date().getDay()];

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-400">
        <RefreshCw size={20} className="animate-spin mr-2" /> 불러오는 중...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">당직 시간표</h2>
          <p className="text-sm text-gray-500 mt-0.5">
            요일별 담당자를 지정하면 승인 창에서 해당 담당자가 먼저 표시됩니다.
            저장 시 엑셀 책임자 시트(B열)에도 자동으로 반영됩니다.
          </p>
        </div>
        <button
          onClick={handleSave}
          disabled={saving}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            saved
              ? 'bg-emerald-100 text-emerald-700'
              : 'bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60'
          }`}
        >
          {saved
            ? <><CheckCircle size={15} /> 저장됨</>
            : <><Save size={15} /> {saving ? '저장 중...' : '저장'}</>}
        </button>
      </div>

      {managers.length === 0 ? (
        <div className="text-center py-16 text-gray-400 text-sm">
          엑셀 책임자 시트에 담당자가 없습니다
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="text-left px-5 py-3 font-semibold text-gray-700 w-32">담당자</th>
                {DAYS.map(day => (
                  <th key={day} className="text-center px-3 py-3 font-semibold w-14">
                    <span className={`
                      inline-flex items-center justify-center w-8 h-8 rounded-full text-sm font-bold
                      ${day === today
                        ? 'bg-blue-600 text-white'
                        : day === '토' ? 'text-blue-500'
                        : day === '일' ? 'text-red-500'
                        : 'text-gray-700'}
                    `}>
                      {day}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {managers.map(manager => (
                <tr key={manager} className="hover:bg-gray-50 transition-colors">
                  <td className="px-5 py-3 font-medium text-gray-900">{manager}</td>
                  {DAYS.map(day => {
                    const checked = (schedule[day] ?? []).includes(manager);
                    return (
                      <td key={day} className="text-center px-3 py-3">
                        <button
                          onClick={() => toggle(manager, day)}
                          className={`
                            w-8 h-8 rounded-lg border-2 transition-all duration-150 mx-auto flex items-center justify-center
                            ${checked
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'border-gray-200 hover:border-blue-300 text-transparent hover:text-blue-200'}
                          `}
                        >
                          ✓
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 오늘 당직 요약 */}
      <div className="bg-blue-50 border border-blue-100 rounded-xl px-5 py-4">
        <p className="text-sm font-semibold text-blue-800 mb-1.5">
          오늘({today}요일) 당직
        </p>
        <div className="flex flex-wrap gap-2">
          {(schedule[today] ?? []).length === 0 ? (
            <span className="text-sm text-blue-400">지정된 담당자 없음</span>
          ) : (
            (schedule[today] ?? []).map(m => (
              <span key={m} className="bg-blue-600 text-white text-xs font-medium px-3 py-1 rounded-full">
                {m}
              </span>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
