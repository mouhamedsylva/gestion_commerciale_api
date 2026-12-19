import { base32, codeTotp, pasCourant, verifierTotp } from './totp';

const secret = Buffer.from('12345678901234567890');

describe('TOTP', () => {
  // Vecteurs de la RFC 6238, réduits à 6 chiffres.
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [20000000000, '353130'],
  ])('à %i s : %s', (secondes, code) => {
    expect(codeTotp(secret, pasCourant(secondes * 1000))).toBe(code);
  });

  it('encode le secret en base32', () => {
    expect(base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('tolère une période d’écart et refuse la réutilisation', () => {
    const t = 1_000_000_000_000;
    const pas = pasCourant(t);
    const verifier = (p: number, dernier: number | null = null) =>
      verifierTotp(secret, codeTotp(secret, p), dernier, t);
    expect(verifier(pas - 1)).toBe(pas - 1);
    expect(verifier(pas + 1)).toBe(pas + 1);
    expect(verifier(pas + 3)).toBeNull();
    expect(verifier(pas, pas)).toBeNull();
  });
});
