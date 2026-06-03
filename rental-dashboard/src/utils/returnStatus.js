/**
 * 반납 상태: O(정상반납) / △(지각반납) / X(미반납) — 엑셀에 기록되는 값
 * 우산 포함 → 대여 익일 18:30 마감, 나머지 → 당일 18:30 마감
 */

const DEADLINE_HOUR = 18;
const DEADLINE_MIN  = 30;

function isUmbrella(rental) {
  return [rental.item1, rental.item2, rental.item3, rental.item4]
    .some(name => name && name.includes('우산'));
}

export function calcReturnStatus(rental, now = new Date()) {
  const [year, month, day] = rental.date.split('-').map(Number);
  const extraDays = isUmbrella(rental) ? 1 : 0;
  const deadline = new Date(year, month - 1, day + extraDays, DEADLINE_HOUR, DEADLINE_MIN, 0);
  return now <= deadline ? 'O' : '△';
}

export function getStatusLabel(status) {
  switch (status) {
    case 'O':  return '정상 반납';
    case '△':  return '지각 반납';
    case 'X':  return '미반납';
    default:   return status || '대여중';
  }
}

export function getStatusColor(status) {
  switch (status) {
    case 'O':  return 'bg-emerald-100 text-emerald-700';
    case '△':  return 'bg-amber-100   text-amber-700';
    case 'X':  return 'bg-red-100     text-red-700';
    default:   return 'bg-blue-100    text-blue-700';
  }
}

export function getDeadlineText(rental) {
  if (!rental?.date) return '';
  const extra = isUmbrella(rental) ? 1 : 0;
  const [y, m, d] = rental.date.split('-').map(Number);
  const deadline = new Date(y, m - 1, d + extra, DEADLINE_HOUR, DEADLINE_MIN);
  const mo = String(deadline.getMonth() + 1).padStart(2, '0');
  const da = String(deadline.getDate()).padStart(2, '0');
  return `${mo}/${da} ${DEADLINE_HOUR}:${String(DEADLINE_MIN).padStart(2, '0')} 까지${extra ? ' (익일)' : ''}`;
}
