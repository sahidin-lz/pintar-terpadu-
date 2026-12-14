import type { AttendanceStatus } from '../types';

export interface StatusStampSpec {
  code: AttendanceStatus;
  label: string;
  shortLabel: string;
  hexLight: string;
  hexDark: string;
  /** Solid active stamp button classes (high contrast light + dark) */
  activeBtn: string;
  /** Inactive stamp button classes */
  idleBtn: string;
  /** Compact inline stamp badge for tables, summaries, and portal */
  stamp: string;
  /** Subtle text color for inline counters */
  text: string;
  /** Solid bar fill color for progress/breakdown strips */
  bar: string;
}

export const STATUS_ORDER: AttendanceStatus[] = ['H', 'T', 'S', 'I', 'A'];

export const STATUS_STAMPS: Record<AttendanceStatus, StatusStampSpec> = {
  H: {
    code: 'H',
    label: 'Hadir',
    shortLabel: 'H',
    hexLight: '#1f8a5b',
    hexDark: '#4cc38a',
    activeBtn:
      'bg-[#1f8a5b] text-white border-[#1f8a5b] dark:bg-[#4cc38a] dark:text-[#0a0f1d] dark:border-[#4cc38a] shadow-xs',
    idleBtn:
      'bg-white text-slate-600 border-slate-200 hover:border-[#1f8a5b]/60 hover:text-[#1f8a5b] dark:bg-[#151d33] dark:text-slate-300 dark:border-[#273454] dark:hover:border-[#4cc38a]/60 dark:hover:text-[#4cc38a]',
    stamp:
      'bg-[#1f8a5b]/12 text-[#166643] border border-[#1f8a5b]/25 dark:bg-[#4cc38a]/15 dark:text-[#6ee0aa] dark:border-[#4cc38a]/30',
    text: 'text-[#1f8a5b] dark:text-[#4cc38a]',
    bar: 'bg-[#1f8a5b] dark:bg-[#4cc38a]',
  },
  T: {
    code: 'T',
    label: 'Terlambat',
    shortLabel: 'T',
    hexLight: '#b7791f',
    hexDark: '#e0ac4c',
    activeBtn:
      'bg-[#b7791f] text-white border-[#b7791f] dark:bg-[#e0ac4c] dark:text-[#0a0f1d] dark:border-[#e0ac4c] shadow-xs',
    idleBtn:
      'bg-white text-slate-600 border-slate-200 hover:border-[#b7791f]/60 hover:text-[#b7791f] dark:bg-[#151d33] dark:text-slate-300 dark:border-[#273454] dark:hover:border-[#e0ac4c]/60 dark:hover:text-[#e0ac4c]',
    stamp:
      'bg-[#b7791f]/12 text-[#8f5c12] border border-[#b7791f]/25 dark:bg-[#e0ac4c]/15 dark:text-[#ecc06b] dark:border-[#e0ac4c]/30',
    text: 'text-[#b7791f] dark:text-[#e0ac4c]',
    bar: 'bg-[#b7791f] dark:bg-[#e0ac4c]',
  },
  S: {
    code: 'S',
    label: 'Sakit',
    shortLabel: 'S',
    hexLight: '#2b6cb0',
    hexDark: '#6aa6ec',
    activeBtn:
      'bg-[#2b6cb0] text-white border-[#2b6cb0] dark:bg-[#6aa6ec] dark:text-[#0a0f1d] dark:border-[#6aa6ec] shadow-xs',
    idleBtn:
      'bg-white text-slate-600 border-slate-200 hover:border-[#2b6cb0]/60 hover:text-[#2b6cb0] dark:bg-[#151d33] dark:text-slate-300 dark:border-[#273454] dark:hover:border-[#6aa6ec]/60 dark:hover:text-[#6aa6ec]',
    stamp:
      'bg-[#2b6cb0]/12 text-[#1e4f85] border border-[#2b6cb0]/25 dark:bg-[#6aa6ec]/15 dark:text-[#89baf2] dark:border-[#6aa6ec]/30',
    text: 'text-[#2b6cb0] dark:text-[#6aa6ec]',
    bar: 'bg-[#2b6cb0] dark:bg-[#6aa6ec]',
  },
  I: {
    code: 'I',
    label: 'Izin',
    shortLabel: 'I',
    hexLight: '#6b46c1',
    hexDark: '#a58af0',
    activeBtn:
      'bg-[#6b46c1] text-white border-[#6b46c1] dark:bg-[#a58af0] dark:text-[#0a0f1d] dark:border-[#a58af0] shadow-xs',
    idleBtn:
      'bg-white text-slate-600 border-slate-200 hover:border-[#6b46c1]/60 hover:text-[#6b46c1] dark:bg-[#151d33] dark:text-slate-300 dark:border-[#273454] dark:hover:border-[#a58af0]/60 dark:hover:text-[#a58af0]',
    stamp:
      'bg-[#6b46c1]/12 text-[#52319c] border border-[#6b46c1]/25 dark:bg-[#a58af0]/15 dark:text-[#bca6f5] dark:border-[#a58af0]/30',
    text: 'text-[#6b46c1] dark:text-[#a58af0]',
    bar: 'bg-[#6b46c1] dark:bg-[#a58af0]',
  },
  A: {
    code: 'A',
    label: 'Alfa',
    shortLabel: 'A',
    hexLight: '#c53030',
    hexDark: '#f27a7a',
    activeBtn:
      'bg-[#c53030] text-white border-[#c53030] dark:bg-[#f27a7a] dark:text-[#0a0f1d] dark:border-[#f27a7a] shadow-xs',
    idleBtn:
      'bg-white text-slate-600 border-slate-200 hover:border-[#c53030]/60 hover:text-[#c53030] dark:bg-[#151d33] dark:text-slate-300 dark:border-[#273454] dark:hover:border-[#f27a7a]/60 dark:hover:text-[#f27a7a]',
    stamp:
      'bg-[#c53030]/12 text-[#9b2020] border border-[#c53030]/25 dark:bg-[#f27a7a]/15 dark:text-[#f59797] dark:border-[#f27a7a]/30',
    text: 'text-[#c53030] dark:text-[#f27a7a]',
    bar: 'bg-[#c53030] dark:bg-[#f27a7a]',
  },
};
