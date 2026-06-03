import { useState, useEffect } from 'react';
import { Save, CheckCircle, RefreshCw } from 'lucide-react';

const SETTINGS_META = [
  {
    key: 'auto_approve',
    title: '자동 승인 에이전트',
    desc: 'Zapier+ChatGPT가 대여 이력을 조회해 문제 없으면 자동 승인합니다. OFF 시 AI 판단은 모달에 표시만 됩니다.',
    tag: 'AI 에이전트',
    tagColor: 'bg-purple-100 text-purple-700',
  },
  {
    key: 'auto_email_enabled',
    title: '18:00 반납 안내 이메일 자동 발송',
    desc: '매일 오후 6시, 현재 대여 중인 모든 인원에게 반납 안내 이메일을 자동으로 발송합니다.',
    tag: '스케줄',
    tagColor: 'bg-blue-100 text-blue-700',
  },
];

const ESCALATION_META = [
  {
    key: 'escalation_stage1_enabled',
    title: '1단계 알림 (당일 18:40)',
    desc: '반납 기한 10분 후, 연체자에게 친절한 첫 번째 알림 이메일을 발송합니다.',
  },
  {
    key: 'escalation_stage2_enabled',
    title: '2단계 알림 (다음날 09:00)',
    desc: '1일 이상 연체 시 더 강한 문구로 재알림을 발송합니다.',
  },
  {
    key: 'escalation_stage3_enabled',
    title: '3단계 알림 (3일+ 초과, 09:00)',
    desc: '3일 이상 연체 시 서비스 이용 제한 예정 경고를 발송합니다. 1회만 발송됩니다.',
  },
  {
    key: 'escalation_summary_enabled',
    title: '관리자 연체 요약 이메일',
    desc: '지정된 시각에 관리자 이메일로 전체 연체자 목록을 발송합니다.',
    hasExtra: true,
  },
];

function SettingRow({ item, settings, toggle, setSettings }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 px-5 py-4 space-y-3">
      <div className="flex items-center gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="font-semibold text-gray-900 text-sm">{item.title}</span>
            {item.tag && (
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${item.tagColor}`}>
                {item.tag}
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 leading-relaxed">{item.desc}</p>
        </div>
        <div className="shrink-0 flex items-center gap-3">
          <span className={`text-xs font-semibold ${settings[item.key] ? 'text-emerald-600' : 'text-gray-400'}`}>
            {settings[item.key] ? 'ON' : 'OFF'}
          </span>
          <Toggle value={!!settings[item.key]} onChange={() => toggle(item.key)} />
        </div>
      </div>
      {/* 관리자 이메일 + 발송 시각 입력 (요약 설정일 때만) */}
      {item.hasExtra && settings[item.key] && (
        <div className="pt-2 border-t border-gray-100 grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">수신 이메일</label>
            <input
              type="email"
              value={settings.escalation_summary_email || ''}
              onChange={e => setSettings(p => ({ ...p, escalation_summary_email: e.target.value }))}
              placeholder="admin@example.com"
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">발송 시각</label>
            <input
              type="time"
              value={settings.escalation_summary_time || '18:30'}
              onChange={e => setSettings(p => ({ ...p, escalation_summary_time: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Toggle({ value, onChange }) {
  return (
    <button
      onClick={() => onChange(!value)}
      className={`relative w-12 h-6 rounded-full transition-colors duration-200 focus:outline-none ${
        value ? 'bg-emerald-500' : 'bg-gray-300'
      }`}
    >
      <span className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full shadow transition-transform duration-200 ${
        value ? 'translate-x-6' : 'translate-x-0'
      }`} />
    </button>
  );
}

export default function Settings() {
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch('/api/settings')
      .then(r => r.json())
      .then(data => { setSettings(data); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (_) {}
    setSaving(false);
  }

  function toggle(key) {
    setSettings(prev => ({ ...prev, [key]: !prev[key] }));
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-400">
        <RefreshCw size={20} className="animate-spin mr-2" /> 불러오는 중...
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">설정</h2>
          <p className="text-sm text-gray-500 mt-0.5">시스템 동작 방식을 설정합니다.</p>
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

      {/* 기본 설정 */}
      <div className="space-y-3">
        {SETTINGS_META.map(item => (
          <SettingRow key={item.key} item={item} settings={settings} toggle={toggle} setSettings={setSettings} />
        ))}
      </div>

      {/* 연체 에스컬레이션 */}
      <div>
        <h3 className="text-sm font-bold text-gray-700 mb-3 flex items-center gap-2">
          <span className="bg-red-100 text-red-700 text-xs px-2 py-0.5 rounded-full font-semibold">에스컬레이션</span>
          연체 자동 알림
        </h3>
        <div className="space-y-3">
          {ESCALATION_META.map(item => (
            <SettingRow key={item.key} item={item} settings={settings} toggle={toggle} setSettings={setSettings} />
          ))}
        </div>
      </div>
    </div>
  );
}
