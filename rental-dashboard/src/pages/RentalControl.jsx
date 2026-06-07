import { useState, useEffect, useRef, useCallback } from 'react';
import { Power, Clock, AlertCircle, CheckCircle, Loader2 } from 'lucide-react';

const API = 'http://localhost:8000';

const PRESET_REASONS = [
  '대여 가능시간이 아닙니다',
  '물품 재고 점검 중입니다',
  '운영진 부재 중입니다',
  '공휴일로 운영하지 않습니다',
];

function Toggle({ value, onChange, size = 'md' }) {
  const s = size === 'lg'
    ? { track: 'w-16 h-8', thumb: 'w-6 h-6 top-1 left-1', on: 'translate-x-8' }
    : { track: 'w-12 h-6', thumb: 'w-4 h-4 top-1 left-1', on: 'translate-x-6' };
  return (
    <button
      onClick={() => onChange(!value)}
      className={`relative ${s.track} rounded-full transition-colors duration-200 focus:outline-none shrink-0 ${value ? 'bg-emerald-500' : 'bg-gray-300'}`}
    >
      <span className={`absolute ${s.thumb} bg-white rounded-full shadow transition-transform duration-200 ${value ? s.on : 'translate-x-0'}`} />
    </button>
  );
}

function TimeInput({ value, onChange }) {
  return (
    <input
      type="time"
      value={value || ''}
      onChange={e => onChange(e.target.value)}
      className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 w-36"
    />
  );
}

export default function RentalControl() {
  const [status, setStatus] = useState({
    open: true,
    reason: '대여 가능시간이 아닙니다',
    auto_schedule: false,
    open_time: '09:00',
    close_time: '18:30',
  });
  const [saveState, setSaveState] = useState('idle'); // idle | saving | saved | error
  const [customReason, setCustomReason] = useState(false);

  // 항상 최신 status를 참조하기 위한 ref
  const statusRef = useRef(status);
  useEffect(() => { statusRef.current = status; }, [status]);

  const debounceTimer = useRef(null);

  // 서버 저장 (공통)
  const persist = useCallback(async (s) => {
    setSaveState('saving');
    try {
      await fetch(`${API}/api/rental-status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(s),
      });
      setSaveState('saved');
      setTimeout(() => setSaveState('idle'), 2000);
    } catch {
      setSaveState('error');
    }
  }, []);

  // 즉시 저장 (토글, 프리셋 버튼)
  const patchNow = useCallback((key, value) => {
    setStatus(prev => {
      const next = { ...prev, [key]: value };
      statusRef.current = next;
      persist(next);
      return next;
    });
  }, [persist]);

  // 디바운스 저장 (텍스트·시간 입력)
  const patchDebounced = useCallback((key, value) => {
    setStatus(prev => ({ ...prev, [key]: value }));
    clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => persist(statusRef.current), 800);
  }, [persist]);

  // 초기 로드 + SSE
  useEffect(() => {
    fetch(`${API}/api/rental-status`)
      .then(r => r.json())
      .then(d => {
        setStatus(d);
        statusRef.current = d;
        setCustomReason(!PRESET_REASONS.includes(d.reason));
      })
      .catch(() => {});

    const es = new EventSource(`${API}/api/events`);
    es.addEventListener('rental_status', e => {
      const d = JSON.parse(e.data);
      setStatus(prev => {
        const next = { ...prev, open: d.open, ...(d.reason ? { reason: d.reason } : {}) };
        statusRef.current = next;
        return next;
      });
    });
    return () => { es.close(); clearTimeout(debounceTimer.current); };
  }, []);

  const SaveIndicator = () => {
    if (saveState === 'saving') return <span className="flex items-center gap-1 text-xs text-gray-400"><Loader2 size={12} className="animate-spin" /> 저장 중</span>;
    if (saveState === 'saved')  return <span className="flex items-center gap-1 text-xs text-emerald-600"><CheckCircle size={12} /> 저장됨</span>;
    if (saveState === 'error')  return <span className="text-xs text-red-500">저장 실패</span>;
    return null;
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* 헤더 */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-gray-900">대여 운영 제어</h2>
          <p className="text-xs text-gray-500 mt-0.5">대여 가능 여부와 자동 스케줄을 관리합니다.</p>
        </div>
        <SaveIndicator />
      </div>

      {/* 대여 ON/OFF */}
      <div className="bg-white rounded-2xl border border-gray-200 px-6 py-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center ${status.open ? 'bg-emerald-100' : 'bg-red-100'}`}>
              <Power size={20} className={status.open ? 'text-emerald-600' : 'text-red-500'} />
            </div>
            <div>
              <p className="font-bold text-gray-900 text-base">
                현재 대여 {status.open ? '가능' : '불가'}
              </p>
              <p className={`text-xs mt-0.5 font-medium ${status.open ? 'text-emerald-600' : 'text-red-500'}`}>
                {status.open ? '대여 신청을 받고 있습니다' : status.reason}
              </p>
            </div>
          </div>
          <Toggle value={status.open} onChange={v => patchNow('open', v)} size="lg" />
        </div>
      </div>

      {/* 중단 사유 */}
      <div className="bg-white rounded-2xl border border-gray-200 px-6 py-5 space-y-3">
        <div className="flex items-center gap-2 mb-1">
          <AlertCircle size={15} className="text-gray-400" />
          <p className="text-sm font-bold text-gray-700">대여 중단 사유</p>
        </div>
        <p className="text-xs text-gray-400">대여 불가 시 카카오톡 챗봇에 표시되는 메시지입니다.</p>

        <div className="grid grid-cols-2 gap-2">
          {PRESET_REASONS.map(r => (
            <button
              key={r}
              onClick={() => {
                setCustomReason(false);
                patchNow('reason', r);
              }}
              className={`text-left px-3 py-2 rounded-lg text-xs border transition-colors ${
                status.reason === r && !customReason
                  ? 'border-blue-500 bg-blue-50 text-blue-700 font-semibold'
                  : 'border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50'
              }`}
            >
              {r}
            </button>
          ))}
          <button
            onClick={() => setCustomReason(true)}
            className={`text-left px-3 py-2 rounded-lg text-xs border transition-colors ${
              customReason
                ? 'border-blue-500 bg-blue-50 text-blue-700 font-semibold'
                : 'border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50'
            }`}
          >
            직접 입력...
          </button>
        </div>

        {customReason && (
          <input
            type="text"
            value={status.reason}
            onChange={e => patchDebounced('reason', e.target.value)}
            placeholder="중단 사유를 입력하세요"
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 mt-1"
            autoFocus
          />
        )}
      </div>

      {/* 자동 스케줄 */}
      <div className="bg-white rounded-2xl border border-gray-200 px-6 py-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock size={15} className="text-gray-400" />
            <p className="text-sm font-bold text-gray-700">자동 시간 스케줄</p>
          </div>
          <Toggle value={!!status.auto_schedule} onChange={v => patchNow('auto_schedule', v)} />
        </div>
        <p className="text-xs text-gray-400 -mt-2">
          설정한 시각에 자동으로 대여를 시작·종료합니다.
        </p>

        <div className={`grid grid-cols-2 gap-4 pt-2 border-t border-gray-100 ${!status.auto_schedule ? 'opacity-40 pointer-events-none' : ''}`}>
          <div>
            <label className="text-xs font-semibold text-gray-500 block mb-1.5">대여 시작</label>
            <TimeInput value={status.open_time} onChange={v => patchDebounced('open_time', v)} />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 block mb-1.5">대여 종료</label>
            <TimeInput value={status.close_time} onChange={v => patchDebounced('close_time', v)} />
          </div>
        </div>

        {status.auto_schedule && (
          <div className="bg-blue-50 rounded-lg px-4 py-2.5 text-xs text-blue-700">
            매일 <strong>{status.open_time}</strong> 대여 시작 → <strong>{status.close_time}</strong> 자동 종료
          </div>
        )}
      </div>

      {/* 카카오톡 챗봇 API 안내 */}
      <div className="bg-gray-50 rounded-2xl border border-gray-200 px-6 py-4 space-y-1.5">
        <p className="text-xs font-bold text-gray-600">카카오톡 챗봇 연동 엔드포인트</p>
        <code className="block text-xs text-gray-500 font-mono bg-white border border-gray-200 rounded-lg px-3 py-2">
          GET /api/rental-status
        </code>
        <p className="text-xs text-gray-400">
          챗봇에서 이 엔드포인트를 호출하면 <code className="font-mono">open</code>, <code className="font-mono">reason</code> 필드로 안내 메시지를 구성할 수 있습니다.
          대여 신청 웹훅(<code className="font-mono">POST /api/webhook/zapier</code>) 응답에도 동일 필드가 포함됩니다.
        </p>
      </div>
    </div>
  );
}
