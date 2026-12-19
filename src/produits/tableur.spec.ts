import { ecrireCsv, ecrireXlsx, lireNombre, lireTableau } from './tableur';

describe('tableur', () => {
  it.each([
    ['1 500', 1500],
    ['1\u00a0500 FCFA', 1500],
    ['1\u202f500 F', 1500],
    ['2,5', 2.5],
    ['-3', -3],
    ['abc', null],
    ['1.500.000', null],
    ['', null],
  ])('lit le nombre « %s »', (texte, attendu) => {
    expect(lireNombre(texte)).toBe(attendu);
  });

  const attendu = [
    ['Nom', 'Prix'],
    ['Écrou', '2.5'],
  ];
  it('relit un fichier Excel', async () => {
    const lignes = [
      ['Nom', 'Prix'],
      ['Écrou', 2.5],
    ];
    const fichier = await ecrireXlsx([{ nom: 'Produits', lignes }]);
    expect(await lireTableau(fichier)).toEqual(attendu);
  });

  it.each([
    ['UTF-8 avec BOM', Buffer.from('\ufeffNom;Prix\r\nÉcrou;2.5\r\n')],
    ['Windows-1252', Buffer.from('Nom;Prix\r\nÉcrou;2.5\r\n', 'latin1')],
    ['virgules', Buffer.from('Nom,Prix\nÉcrou,2.5\n')],
  ])('lit un CSV : %s', async (_, fichier) => {
    expect(await lireTableau(fichier)).toEqual(attendu);
  });

  it('neutralise les formules et protège les séparateurs du CSV', () => {
    const csv = ecrireCsv([['=HYPERLINK("x")', 'a;b', 1.5, null]]).toString();
    expect(csv).toBe('\ufeff"\'=HYPERLINK(""x"")";"a;b";1,5;\r\n');
  });

  it('refuse un fichier d’un autre type', async () => {
    await expect(lireTableau(Buffer.from([0, 1, 2, 0]))).rejects.toThrow();
    await expect(
      lireTableau(Buffer.from('504b030400', 'hex')),
    ).rejects.toThrow();
  });
});
