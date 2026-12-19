import { etatAbonnement } from './abonnement';

describe('etatAbonnement', () => {
  const le = (jour: string) => new Date(`2026-${jour}T00:00:00Z`);
  const statut = (fin: string | null, maintenant: string) =>
    etatAbonnement(
      {
        plan: 'pro',
        essaiFinLe: le('03-10'),
        abonnementFinLe: fin ? le(fin) : null,
      },
      le(maintenant),
    ).statut;

  it.each([
    [null, '03-09', 'essai'],
    [null, '03-10', 'grace'],
    [null, '03-16', 'grace'],
    [null, '03-17', 'lecture_seule'],
    ['05-01', '04-30', 'actif'],
    ['05-01', '05-01', 'grace'],
    ['05-01', '05-08', 'lecture_seule'],
  ])('payé jusqu’au %s, le %s : %s', (fin, maintenant, attendu) => {
    expect(statut(fin, maintenant)).toBe(attendu);
  });
});
