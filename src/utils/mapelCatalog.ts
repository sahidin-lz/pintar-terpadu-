/**
 * Daftar lengkap seluruh Mata Pelajaran (Akademik SMA / Kurikulum Merdeka / K13,
 * Muatan Lokal, dan Keislaman / Al-Qur'an Boarding School).
 * Selalu digabungkan dengan mapel yang tercatat di database jadwal & ujian.
 */

export const MASTER_MAPEL_AKADEMIK: string[] = [
  'ANTROPOLOGI',
  'AQIDAH AKHLAK',
  'BAHASA ARAB',
  'BAHASA INDONESIA',
  'BAHASA INDONESIA TINGKAT LANJUT',
  'BAHASA INGGRIS',
  'BAHASA INGGRIS TINGKAT LANJUT',
  'BAHASA LAMPUNG',
  'BIMBINGAN KONSELING (BK)',
  'BINA PRIBADI ISLAM (BPI)',
  'BIOLOGI',
  'EKONOMI',
  'FIQIH',
  'FIQIH IBADAH',
  'FISIKA',
  'GEOGRAFI',
  'HADITS',
  'INFORMATIKA',
  'KEISLAMAN / DINIYAH',
  'KIMIA',
  'KTI / KIR',
  'MATEMATIKA',
  'MATEMATIKA PEMINATAN',
  'MATEMATIKA TINGKAT LANJUT',
  'MATEMATIKA WAJIB',
  'NAHWU SHARAF',
  'PAI',
  'PENDIDIKAN AGAMA ISLAM',
  'PENDIDIKAN PANCASILA / PPKN',
  'PJOK',
  'PRAKARYA DAN KEWIRAUSAHAAN (PKWU)',
  'SEJARAH',
  'SEJARAH INDONESIA',
  'SEJARAH PEMINATAN',
  'SENI BUDAYA',
  'SIRAH NABAWIYAH',
  'SKI (SEJARAH KEBUDAYAAN ISLAM)',
  'SOSIOLOGI',
  'TAFSIR',
  'TIK',
];

export const MASTER_MAPEL_ALQURAN: string[] = [
  "AL-QUR'AN",
  "AL-QUR'AN HADITS",
  "HALAQAH AL-QUR'AN",
  "KBM AL-QUR'AN",
  "TAHFIDZ AL-QUR'AN",
  "TAHSIN AL-QUR'AN",
];

export const ALL_STANDARD_MAPEL: string[] = Array.from(
  new Set([...MASTER_MAPEL_AKADEMIK, ...MASTER_MAPEL_ALQURAN]),
).sort((a, b) => a.localeCompare(b, 'id'));

export function mergeAllMapelOptions(
  ...lists: Array<Array<string | null | undefined> | undefined>
): string[] {
  const set = new Set<string>(ALL_STANDARD_MAPEL);
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const clean = String(raw || '').trim().toUpperCase();
      if (clean && clean !== '-') {
        set.add(clean);
      }
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
}
