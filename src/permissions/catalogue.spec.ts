import {
  couvre,
  JOKER,
  ROLES_PREDEFINIS,
  TOUTES_PERMISSIONS,
} from './catalogue';

const role = (code: string) =>
  ROLES_PREDEFINIS.find((r) => r.code === code)!.permissions;

describe('permissions', () => {
  it('le joker couvre tout, mais rien d’autre ne couvre le joker', () => {
    expect(couvre([JOKER], [...TOUTES_PERMISSIONS, JOKER])).toBe(true);
    expect(couvre(TOUTES_PERMISSIONS, [JOKER])).toBe(false);
  });

  it.each(['vendeur', 'magasinier'])(
    '%s ne voit ni prix d’achat ni bénéfices',
    (code) => {
      expect(role(code)).not.toContain('sensible:voir_prix_achat');
      expect(role(code)).not.toContain('sensible:voir_benefices');
    },
  );

  it('le gérant n’accède pas à l’abonnement', () => {
    expect(role('gerant').filter((p) => p.startsWith('abonnement'))).toEqual(
      [],
    );
  });
});
