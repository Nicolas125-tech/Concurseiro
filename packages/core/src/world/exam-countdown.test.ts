import { describe, expect, it } from 'vitest';
import type { ClockPort } from '../ports/clock.port';
import type { ExamProfileStatus } from '../settings/local-settings.types';
import {
  classifyAndSortExams,
  classifyExamCountdown,
  formatExamDatePtBr,
  getExamStatusLabel,
} from './exam-countdown';

class FixedClockAdapter implements ClockPort {
  private readonly iso: string;

  constructor(iso: string) {
    this.iso = iso;
  }

  nowMs(): number {
    return Date.parse(this.iso);
  }

  nowIso(): string {
    return this.iso;
  }
}

describe('classifyExamCountdown', () => {
  const clock = new FixedClockAdapter('2026-12-31T23:55:00.000Z');
  const todayIso = clock.nowIso();

  it('classifica 42 dias como upcoming', () => {
    expect(classifyExamCountdown('2027-02-11', todayIso, 'active')).toEqual({
      kind: 'upcoming',
      daysRemaining: 42,
      label: '42 dias',
    });
  });

  it('respeita limiar exato entre final_sprint (15 dias) e upcoming (16 dias)', () => {
    expect(classifyExamCountdown('2027-01-15', todayIso, 'active')).toEqual({
      kind: 'final_sprint',
      daysRemaining: 15,
      label: '15 dias',
    });
    expect(classifyExamCountdown('2027-01-16', todayIso, 'active')).toEqual({
      kind: 'upcoming',
      daysRemaining: 16,
      label: '16 dias',
    });
  });

  it('usa singular para 1 dia em final_sprint', () => {
    expect(classifyExamCountdown('2027-01-01', todayIso, 'active')).toEqual({
      kind: 'final_sprint',
      daysRemaining: 1,
      label: '1 dia',
    });
  });

  it('classifica 0 dias como today', () => {
    expect(classifyExamCountdown('2026-12-31', todayIso, 'active')).toEqual({
      kind: 'today',
      daysRemaining: 0,
      label: 'Hoje',
    });
  });

  it('classifica -3 dias como past', () => {
    expect(classifyExamCountdown('2026-12-28', todayIso, 'active')).toEqual({
      kind: 'past',
      daysRemaining: -3,
      label: 'Encerrada',
    });
  });

  it('classifica datas ausentes como undated', () => {
    expect(classifyExamCountdown(null, todayIso, 'active')).toEqual({
      kind: 'undated',
      daysRemaining: null,
      label: 'Sem data',
    });
    expect(classifyExamCountdown(undefined, todayIso, 'active')).toEqual({
      kind: 'undated',
      daysRemaining: null,
      label: 'Sem data',
    });
    expect(classifyExamCountdown('   ', todayIso, 'active')).toEqual({
      kind: 'undated',
      daysRemaining: null,
      label: 'Sem data',
    });
  });

  it('prioriza status archived sobre qualquer data', () => {
    expect(classifyExamCountdown('2027-02-11', todayIso, 'archived')).toEqual({
      kind: 'archived',
      daysRemaining: null,
      label: 'Arquivada',
    });
    expect(classifyExamCountdown(null, todayIso, 'archived')).toEqual({
      kind: 'archived',
      daysRemaining: null,
      label: 'Arquivada',
    });
  });

  it('trata datas malformadas ou inexistentes no calendário sem lançar erro nem NaN', () => {
    for (const invalid of ['2027-02-31', '2026-13-01', 'not-a-date', '2027/06/01', '15-01-2027']) {
      expect(classifyExamCountdown(invalid, todayIso, 'active')).toEqual({
        kind: 'undated',
        daysRemaining: null,
        label: 'Sem data',
      });
    }
    expect(classifyExamCountdown('2027-02-11', 'invalid-today', 'active')).toEqual({
      kind: 'undated',
      daysRemaining: null,
      label: 'Sem data',
    });
  });

  it('mantém precisão civil sem drift em ano bissexto e transições de DST', () => {
    const leapClock = new FixedClockAdapter('2024-02-28T23:59:59.000Z');
    expect(classifyExamCountdown('2024-03-01', leapClock.nowIso(), 'active').daysRemaining).toBe(2);

    const dstClock = new FixedClockAdapter('2027-03-13T23:30:00.000Z');
    expect(classifyExamCountdown('2027-03-15', dstClock.nowIso(), 'active').daysRemaining).toBe(2);
  });

  it('formata datas civis em pt-BR sem deslocamento de fuso', () => {
    expect(formatExamDatePtBr('2027-01-15')).toBe('15/01/2027');
    expect(formatExamDatePtBr('2026-12-31')).toBe('31/12/2026');
    expect(formatExamDatePtBr(null)).toBe('Data a definir');
    expect(formatExamDatePtBr('2027-02-30')).toBe('Data a definir');
  });

  it('mapeia labels de status amigáveis para cada classificação', () => {
    expect(getExamStatusLabel('upcoming')).toBe('Ativa');
    expect(getExamStatusLabel('final_sprint')).toBe('Reta final');
    expect(getExamStatusLabel('today')).toBe('Reta final');
    expect(getExamStatusLabel('past')).toBe('Realizada');
    expect(getExamStatusLabel('undated')).toBe('Sem data');
    expect(getExamStatusLabel('archived')).toBe('Arquivada');
  });
});

describe('classifyAndSortExams', () => {
  interface TestExam {
    readonly id: string;
    readonly name: string;
    readonly examDate?: string | null;
    readonly status: ExamProfileStatus;
  }

  it('ordena futuras crescentes → hoje → sem data → passadas → arquivadas sem mutar entrada', () => {
    const clock = new FixedClockAdapter('2026-12-31T12:00:00.000Z');
    const input: TestExam[] = [
      { id: 'arch-1', name: 'BB Arquivado', examDate: '2027-01-05', status: 'archived' },
      { id: 'past-old', name: 'PF Antiga', examDate: '2026-12-10', status: 'active' },
      { id: 'undated-b', name: 'TRT', examDate: null, status: 'active' },
      { id: 'up-42', name: 'TSE', examDate: '2027-02-11', status: 'active' },
      { id: 'today-1', name: 'INSS', examDate: '2026-12-31', status: 'active' },
      { id: 'past-recent', name: 'CGU', examDate: '2026-12-28', status: 'active' },
      { id: 'sprint-1', name: 'TRF 1', examDate: '2027-01-01', status: 'active' },
      { id: 'undated-a', name: 'BACEN', examDate: 'data-invalida', status: 'active' },
      { id: 'sprint-15', name: 'TRF 4', examDate: '2027-01-15', status: 'active' },
    ];
    const originalIds = input.map((item) => item.id);

    const sorted = classifyAndSortExams(input, clock.nowIso());

    expect(input.map((item) => item.id)).toEqual(originalIds);
    expect(sorted.map((entry) => entry.exam.id)).toEqual([
      'sprint-1',
      'sprint-15',
      'up-42',
      'today-1',
      'undated-a',
      'undated-b',
      'past-recent',
      'past-old',
      'arch-1',
    ]);
    expect(sorted[0]?.countdown.kind).toBe('final_sprint');
    expect(sorted[0]?.countdown.label).toBe('1 dia');
    expect(sorted[2]?.countdown.kind).toBe('upcoming');
    expect(sorted[3]?.countdown.kind).toBe('today');
    expect(sorted[4]?.countdown.kind).toBe('undated');
    expect(sorted[6]?.countdown.kind).toBe('past');
    expect(sorted[8]?.countdown.kind).toBe('archived');
  });
});
