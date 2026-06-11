import { useState, useEffect } from 'react';
import { Save, CheckCircle, RefreshCw, Send } from 'lucide-react';

const DAYS = ['월', '화', '수', '목', '금', '토', '일'];

function Toggle({ value, onChange }) {
  return (
    <button
      onClick={() => onChange(!value)}
      className={`relative w-12 h-6 rounded-full transition-colors duration-200 focus:outline-none shrink-0 ${value ? 'bg-emerald-500' : 'bg-gray-300'}`}
    >
      <span className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full shadow transition-transform duration-200 ${value ? 'translate-x-6' : 'translate-x-0'}`} />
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

function Row({ label, desc, tag, tagColor, toggleKey, timeKey, settings, onChange }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 px-5 py-4 space-y-3">
      <div className="flex items-center gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5 flex-wrap">
            <span className="font-semibold text-gray-900 text-sm">{label}</span>
            {tag && <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${tagColor}`}>{tag}</span>}
          </div>
          <p className="text-xs text-gray-500">{desc}</p>
        </div>
        <Toggle value={!!settings[toggleKey]} onChange={v => onChange(toggleKey, v)} />
      </div>
      {timeKey && settings[toggleKey] && (
        <div className="flex items-center gap-3 pt-1 border-t border-gray-100">
          <span className="text-xs text-gray-500 shrink-0">발송 시각</span>
          <TimeInput value={settings[timeKey]} onChange={v => onChange(timeKey, v)} />
        </div>
      )}
    </div>
  );
}

export default function Settings() {
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch('/api/settings').then(r => r.json()).then(d => { setSettings(d); setLoading(false); });
  }, []);

  function change(key, value) {
    setSettings(p => ({ ...p, [key]: value }));
  }

  async function handleSave() {
    setSaving(true);
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
    setSaving(false);
  }

  const [sendingWeekly, setSendingWeekly] = useState(false);
  const [weeklyResult, setWeeklyResult] = useState(null);

  async function sendWeeklyNow() {
    setSendingWeekly(true);
    try {
      const res = await fetch('/api/weekly-summary/send-now', { method: 'POST' });
      const data = await res.json();
      setWeeklyResult(data.ok ? '발송 완료' : '실패');
    } catch {
      setWeeklyResult('실패');
    }
    setSendingWeekly(false);
    setTimeout(() => setWeeklyResult(null), 3000);
  }

  if (loading) return (
    <div className="flex items-center justify-center h-64 text-gray-400">
      <RefreshCw size={20} className="animate-spin mr-2" /> 불러오는 중...
    </div>
  );

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">설정</h2>
          <p className="text-sm text-gray-500 mt-0.5">시간 변경 시 저장하면 스케줄이 즉시 반영됩니다.</p>
        </div>
        <button onClick={handleSave} disabled={saving}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${saved ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60'}`}>
          {saved ? <><CheckCircle size={15} /> 저장됨</> : <><Save size={15} /> {saving ? '저장 중...' : '저장'}</>}
        </button>
      </div>

      {/* 기본 */}
      <div className="space-y-3">
        <Row
          label="자동 승인 에이전트"
          desc="Zapier+ChatGPT가 대여 이력을 조회해 문제 없으면 자동 승인합니다."
          tag="AI 에이전트" tagColor="bg-purple-100 text-purple-700"
          toggleKey="auto_approve"
          settings={settings} onChange={change}
        />
        <Row
          label="반납 안내 이메일 자동 발송"
          desc="현재 대여 중인 전원에게 반납 기한 안내 이메일을 발송합니다."
          tag="스케줄" tagColor="bg-blue-100 text-blue-700"
          toggleKey="auto_email_enabled"
          timeKey="auto_email_time"
          settings={settings} onChange={change}
        />
      </div>

      {/* 연체 에스컬레이션 */}
      <div>
        <h3 className="text-sm font-bold text-gray-700 mb-3 flex items-center gap-2">
          <span className="bg-red-100 text-red-700 text-xs px-2 py-0.5 rounded-full font-semibold">에스컬레이션</span>
          연체 자동 알림
        </h3>
        <div className="space-y-3">
          <Row
            label="1단계 알림 — 당일 연체"
            desc="반납 기한 당일, 설정 시각에 연체자에게 첫 번째 알림을 발송합니다."
            toggleKey="escalation_stage1_enabled"
            timeKey="escalation_stage1_time"
            settings={settings} onChange={change}
          />
          <Row
            label="2단계 알림 — 1일 초과"
            desc="반납 기한 1일 이상 초과 시 강한 톤으로 재알림을 발송합니다."
            toggleKey="escalation_stage2_enabled"
            settings={settings} onChange={change}
          />
          <Row
            label="3단계 알림 — 3일 초과"
            desc="3일 이상 초과 시 서비스 이용 제한 예정 경고를 발송합니다."
            toggleKey="escalation_stage3_enabled"
            settings={settings} onChange={change}
          />
          {/* 2·3단계 공통 발송 시각 */}
          {(settings.escalation_stage2_enabled || settings.escalation_stage3_enabled) && (
            <div className="bg-white rounded-xl border border-gray-200 px-5 py-3 flex items-center gap-3">
              <span className="text-sm text-gray-600">2·3단계 공통 발송 시각</span>
              <TimeInput value={settings.escalation_stage23_time} onChange={v => change('escalation_stage23_time', v)} />
            </div>
          )}
        </div>
      </div>

      {/* 방문 예약 */}
      <div>
        <h3 className="text-sm font-bold text-gray-700 mb-3 flex items-center gap-2">
          <span className="bg-sky-100 text-sky-700 text-xs px-2 py-0.5 rounded-full font-semibold">방문 예약</span>
          카카오 챗봇 방문 예약 시스템
        </h3>
        <div className="bg-white rounded-2xl border border-gray-200 px-5 py-4 space-y-4">
          <div className="flex items-center gap-4">
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-gray-900 text-sm mb-0.5">방문 예약 시스템 활성화</p>
              <p className="text-xs text-gray-500">OFF 시 웹훅으로 예약 요청이 와도 "현재 예약을 받지 않습니다" 응답을 반환합니다.</p>
            </div>
            <Toggle value={!!settings.reservation_enabled} onChange={v => change('reservation_enabled', v)} />
          </div>

          <div className="space-y-3 pt-2 border-t border-gray-100">
            <div className="flex gap-6 flex-wrap items-end">
              <div>
                <label className="text-xs font-semibold text-gray-600 block mb-1">예약 시작 시간</label>
                <select
                  value={settings.reservation_start_hour ?? 9}
                  onChange={e => change('reservation_start_hour', Number(e.target.value))}
                  className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  {Array.from({ length: 24 }, (_, i) => (
                    <option key={i} value={i}>{String(i).padStart(2, '0')}:00</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-600 block mb-1">예약 종료 시간</label>
                <select
                  value={settings.reservation_end_hour ?? 18}
                  onChange={e => change('reservation_end_hour', Number(e.target.value))}
                  className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  {Array.from({ length: 24 }, (_, i) => (
                    <option key={i} value={i}>{String(i).padStart(2, '0')}:00</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-600 block mb-1">슬롯당 최대 예약</label>
                <select
                  value={settings.reservation_max_per_slot ?? 1}
                  onChange={e => change('reservation_max_per_slot', Number(e.target.value))}
                  className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  {[1, 2, 3, 4, 5].map(n => (
                    <option key={n} value={n}>{n}명</option>
                  ))}
                </select>
              </div>
            </div>
            <p className="text-xs text-gray-400">
              예) 시작 09:00 / 종료 18:00 → 09:00~17:00 슬롯 9개 운영
            </p>
          </div>
        </div>
      </div>

      {/* 주간 브리핑 */}
      <div>
        <h3 className="text-sm font-bold text-gray-700 mb-3 flex items-center gap-2">
          <span className="bg-indigo-100 text-indigo-700 text-xs px-2 py-0.5 rounded-full font-semibold">주간 브리핑</span>
          주간 운영 현황 이메일
        </h3>
        <div className="bg-white rounded-2xl border border-gray-200 px-5 py-4 space-y-4">
          <div className="flex items-center gap-4">
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-gray-900 text-sm mb-0.5">주간 브리핑 자동 발송</p>
              <p className="text-xs text-gray-500">최근 7일 대여 현황·인기 물품 요약을 Zapier 웹훅으로 발송합니다.</p>
            </div>
            <Toggle value={!!settings.weekly_summary_enabled} onChange={v => change('weekly_summary_enabled', v)} />
          </div>

          <div className="space-y-3 pt-2 border-t border-gray-100">
            <div>
              <label className="text-xs font-semibold text-gray-600 block mb-1">발송 이메일</label>
              <input type="email"
                value={settings.weekly_summary_email || ''}
                onChange={e => change('weekly_summary_email', e.target.value)}
                placeholder="example@gmail.com"
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </div>

            <div className="flex gap-6 flex-wrap items-end">
              <div>
                <label className="text-xs font-semibold text-gray-600 block mb-1.5">발송 요일</label>
                <div className="flex gap-1">
                  {DAYS.map(d => (
                    <button key={d} onClick={() => change('weekly_summary_day', d)}
                      className={`w-8 h-8 rounded-lg text-xs font-semibold transition-colors ${settings.weekly_summary_day === d ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                      {d}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-600 block mb-1">발송 시각</label>
                <TimeInput value={settings.weekly_summary_time} onChange={v => change('weekly_summary_time', v)} />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button onClick={sendWeeklyNow} disabled={sendingWeekly}
                className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 transition-colors">
                <Send size={13} /> {sendingWeekly ? '발송 중...' : '즉시 발송'}
              </button>
              {weeklyResult && (
                <span className={`text-xs font-medium px-2 py-1 rounded-lg ${weeklyResult === '발송 완료' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                  {weeklyResult}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
