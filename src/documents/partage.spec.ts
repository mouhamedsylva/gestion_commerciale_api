import { creerLien, lireLien } from './partage';

const SECRET = 'secret-de-test';
const PARTAGE = {
  tenantId: '3f2b8c1e-0a4d-4c55-9b1a-7d1f5e2a9c01',
  id: 'a81bc81b-dead-4e5d-abff-90865d1e13b1',
  genre: 'avoir' as const,
};

describe('Liens de partage', () => {
  afterEach(() => jest.useRealTimers());

  it('retrouve le document partagé', () => {
    const { jeton } = creerLien(SECRET, PARTAGE);
    expect(lireLien(SECRET, jeton)).toEqual(PARTAGE);
  });

  it('refuse un lien modifié, d’un autre secret ou illisible', () => {
    const { jeton } = creerLien(SECRET, PARTAGE);
    const o = Buffer.from(jeton, 'base64url');
    for (let i = 0; i < o.length; i++) {
      const modifie = Buffer.from(o);
      modifie[i] ^= 1;
      expect(lireLien(SECRET, modifie.toString('base64url'))).toBeNull();
    }
    expect(lireLien('autre', jeton)).toBeNull();
    expect(lireLien(SECRET, '')).toBeNull();
    expect(lireLien(SECRET, 'x'.repeat(500))).toBeNull();
  });

  it('expire après 30 jours', () => {
    jest.useFakeTimers();
    const { jeton, expireLe } = creerLien(SECRET, PARTAGE);
    jest.setSystemTime(expireLe.getTime() - 1000);
    expect(lireLien(SECRET, jeton)).not.toBeNull();
    jest.setSystemTime(expireLe.getTime() + 1000);
    expect(lireLien(SECRET, jeton)).toBeNull();
  });
});
