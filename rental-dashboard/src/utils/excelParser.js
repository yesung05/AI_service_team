import * as XLSX from 'xlsx';

export function parseExcelFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });

        const result = {
          rentals: [],
          items: {},
          departments: [],
          managers: [],
          staff: [],
        };

        // Sheet 1: 빌려드립니다 (rental records)
        const rentalSheet = workbook.Sheets[workbook.SheetNames[0]];
        if (rentalSheet) {
          const rows = XLSX.utils.sheet_to_json(rentalSheet, { header: 1, defval: null });
          const headers = rows[0];
          result.rentals = rows.slice(1)
            .filter(row => row[0] != null)
            .map(row => ({
              id: row[0],
              date: row[1] instanceof Date ? row[1].toISOString().split('T')[0] : row[1],
              college: row[2] || '',
              department: row[3] || '',
              studentId: row[4] || '',
              name: row[5] || '',
              phone: row[6] || '',
              itemName: row[7] || '',
              itemCode: row[8] || '',
              manager: row[9] || '',
              status: row[10] || '',
              notes: row[11] || '',
            }));
        }

        // Sheet 4: 물품 (items)
        const itemSheet = workbook.Sheets[workbook.SheetNames[3]];
        if (itemSheet) {
          const rows = XLSX.utils.sheet_to_json(itemSheet, { header: 1, defval: null });
          if (rows.length > 0) {
            const categories = rows[0];
            categories.forEach((cat, colIdx) => {
              if (!cat) return;
              result.items[cat] = [];
              for (let r = 1; r < rows.length; r++) {
                const code = rows[r][colIdx];
                if (code) result.items[cat].push(code);
              }
            });
          }
        }

        // Sheet 3: 학부/학과
        const deptSheet = workbook.Sheets[workbook.SheetNames[2]];
        if (deptSheet) {
          const rows = XLSX.utils.sheet_to_json(deptSheet, { header: 1, defval: null });
          result.departments = rows.filter(r => r[0]).map(r => r[0]);
        }

        // Sheet 5: 책임자
        const managerSheet = workbook.Sheets[workbook.SheetNames[4]];
        if (managerSheet) {
          const rows = XLSX.utils.sheet_to_json(managerSheet, { header: 1, defval: null });
          result.managers = rows.slice(1).filter(r => r[0]).map(r => r[0]);
        }

        // Sheet 6: 운영진
        const staffSheet = workbook.Sheets[workbook.SheetNames[5]];
        if (staffSheet) {
          const rows = XLSX.utils.sheet_to_json(staffSheet, { header: 1, defval: null });
          result.staff = rows.slice(2).filter(r => r[1]).map(r => ({
            studentId: r[1],
            name: r[2],
            phone: r[3],
            role: r[4] || '',
          }));
        }

        resolve(result);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

export function exportToExcel(rentals) {
  const data = [
    ['신청번호', '날짜', '학부', '학과', '학번', '이름', '연락처', '품목', '물품번호', '책임자', '반납현황', '비고'],
    ...rentals.map(r => [
      r.id, r.date, r.college, r.department, r.studentId,
      r.name, r.phone, r.itemName, r.itemCode, r.manager, r.status, r.notes,
    ]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '빌려드립니다');
  XLSX.writeFile(wb, '대여관리_내보내기.xlsx');
}

export function getStatusLabel(status) {
  if (status === 'O') return '반납완료';
  if (status === 'X') return '미반납';
  if (status === '분실') return '분실';
  if (!status || status === '') return '대여중';
  return status;
}

export function getStatusColor(status) {
  if (status === 'O') return 'green';
  if (status === 'X') return 'red';
  if (status === '분실') return 'orange';
  return 'blue';
}
