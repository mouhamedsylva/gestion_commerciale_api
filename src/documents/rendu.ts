import { dirname, join } from 'node:path';
import pdfmake from 'pdfmake';
import type {
  Content,
  TableCell,
  TDocumentDefinitions,
} from 'pdfmake/interfaces';
import type { LigneTotal, Modele } from './modele';
import { dateHeure } from './modele';

const POLICES = join(dirname(require.resolve('pdfmake')), '../fonts/Roboto');
const police = (nom: string) => join(POLICES, `Roboto-${nom}.ttf`);
pdfmake.setFonts({
  Roboto: {
    normal: police('Regular'),
    bold: police('Medium'),
    italics: police('Italic'),
    bolditalics: police('MediumItalic'),
  },
});
// Un document ne charge que nos polices : ni réseau, ni autre fichier.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((chemin) => chemin.startsWith(POLICES));

const MM = 72 / 25.4;
const GRIS = '#555555';
const TRAIT = '#cccccc';

export interface Logo {
  type: string;
  contenu: Buffer;
}

export type Format = { type: 'a4' } | { type: 'ticket'; largeur: 58 | 80 };

export async function rendre(
  modele: Modele,
  logo: Logo | null,
  format: Format,
): Promise<Buffer> {
  const definir = (l: Logo | null) =>
    format.type === 'a4' ? a4(modele, l) : ticket(modele, l, format.largeur);
  try {
    return await pdfmake.createPdf(definir(logo)).getBuffer();
  } catch (erreur) {
    // Un logo illisible ne doit pas empêcher d'imprimer une facture.
    if (!logo) throw erreur;
    return pdfmake.createPdf(definir(null)).getBuffer();
  }
}

const image = (logo: Logo, fit: [number, number], reste: object): Content => ({
  image: `data:${logo.type};base64,${logo.contenu.toString('base64')}`,
  fit,
  ...reste,
});

const presents = (...textes: (string | null | undefined | false)[]) =>
  textes.filter((t): t is string => !!t);

const coordonnees = (p: {
  adresse?: string | null;
  telephone?: string | null;
  email?: string | null;
  ninea?: string | null;
  rccm?: string | null;
}) =>
  presents(
    p.adresse,
    p.telephone && `Tél. : ${p.telephone}`,
    p.email,
    p.ninea && `NINEA : ${p.ninea}`,
    p.rccm && `RCCM : ${p.rccm}`,
  );

const base = (m: Modele): Partial<TDocumentDefinitions> => ({
  info: { title: `${m.titre} ${m.numero}`, author: m.emetteur.nom },
  language: 'fr',
});

const ligneTotal = ({ libelle, valeur, fort }: LigneTotal): TableCell[] => [
  { text: libelle, bold: fort },
  { text: valeur, bold: fort, alignment: 'right' },
];

function a4(m: Modele, logo: Logo | null): TDocumentDefinitions {
  const { emetteur: e, client: c } = m;
  return {
    ...base(m),
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 70],
    defaultStyle: { fontSize: 9.5, lineHeight: 1.15 },
    ...(m.tampon && {
      watermark: { text: m.tampon, opacity: 0.12, bold: true },
    }),
    footer: (page, pages) => ({
      margin: [40, 10],
      fontSize: 7.5,
      color: GRIS,
      columns: [
        { text: e.piedDePage ?? '', width: '*' },
        {
          text: `${m.numero} — page ${page}/${pages}`,
          width: 'auto',
          margin: [15, 0, 0, 0],
        },
      ],
    }),
    content: [
      {
        columns: [
          {
            width: '*',
            stack: [
              ...(logo
                ? [image(logo, [150, 65], { margin: [0, 0, 0, 8] })]
                : []),
              { text: e.nom, fontSize: 13, bold: true },
              ...coordonnees(e).map((text) => ({ text, color: GRIS })),
            ],
          },
          {
            width: 'auto',
            alignment: 'right',
            stack: [
              { text: m.titre.toUpperCase(), fontSize: 17, bold: true },
              { text: m.numero, fontSize: 11, margin: [0, 2, 0, 6] },
              { text: `Date : ${dateHeure(m.date)}` },
              ...m.infos.map(([cle, valeur]) => `${cle} : ${valeur}`),
            ],
          },
        ],
        columnGap: 20,
      },
      ...(c
        ? [
            {
              margin: [0, 18, 0, 0] as [number, number, number, number],
              stack: [
                { text: 'CLIENT', fontSize: 7.5, color: GRIS },
                { text: c.nom, bold: true, fontSize: 11 },
                ...coordonnees(c),
              ],
            },
          ]
        : []),
      ...(m.lignes ? [tableauA4(m.lignes)] : []),
      ...(m.totaux.length
        ? [
            {
              margin: [0, 14, 0, 0] as [number, number, number, number],
              unbreakable: true,
              columns: [
                { width: '*', text: '' },
                {
                  width: 260,
                  table: {
                    widths: ['*', 'auto'],
                    body: m.totaux.map(ligneTotal),
                  },
                  layout: {
                    hLineWidth: (i: number) => (i ? 0.5 : 0),
                    vLineWidth: () => 0,
                    hLineColor: () => TRAIT,
                    paddingTop: () => 4,
                    paddingBottom: () => 3,
                  },
                },
              ],
            },
          ]
        : []),
      ...bas(m, 18, GRIS),
      ...(m.signature
        ? [
            {
              margin: [0, 40, 0, 0] as [number, number, number, number],
              unbreakable: true,
              columns: [
                { text: 'Signature du livreur' },
                { text: 'Reçu par (nom, date et signature)' },
              ],
            },
          ]
        : []),
    ],
  };
}

function tableauA4(lignes: NonNullable<Modele['lignes']>): Content {
  const prix = lignes.some((l) => l.prixUnitaire !== undefined);
  const totaux = lignes.some((l) => l.total !== undefined);
  const remises = lignes.some((l) => l.remise !== undefined);
  const droite = (text = '', reste = {}): TableCell => ({
    text,
    alignment: 'right',
    ...reste,
  });
  const entete = { bold: true, fontSize: 8.5 };
  return {
    margin: [0, 18, 0, 0],
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: [
        '*',
        'auto',
        ...[prix, remises, totaux].filter(Boolean).map(() => 'auto'),
      ],
      body: [
        [
          { text: 'Désignation', ...entete },
          droite('Quantité', entete),
          ...(prix ? [droite('Prix unitaire', entete)] : []),
          ...(remises ? [droite('Remise', entete)] : []),
          ...(totaux ? [droite('Total', entete)] : []),
        ],
        ...lignes.map((l): TableCell[] => [
          {
            stack: [
              l.designation,
              { text: `Réf. ${l.reference}`, fontSize: 7.5, color: GRIS },
            ],
          },
          droite(l.quantite),
          ...(prix ? [droite(l.prixUnitaire)] : []),
          ...(remises ? [droite(l.remise)] : []),
          ...(totaux ? [droite(l.total)] : []),
        ]),
      ],
    },
    layout: {
      fillColor: (i) => (i ? null : '#f0f0f0'),
      hLineWidth: () => 0.5,
      vLineWidth: () => 0,
      hLineColor: () => TRAIT,
      paddingLeft: () => 6,
      paddingRight: () => 6,
      paddingTop: () => 5,
      paddingBottom: () => 4,
    },
  };
}

function ticket(
  m: Modele,
  logo: Logo | null,
  largeur: 58 | 80,
): TDocumentDefinitions {
  const { emetteur: e } = m;
  // Largeur réellement imprimable : 48 mm sur 58, 72 mm sur 80.
  const marge = (largeur === 58 ? 5 : 4) * MM;
  const utile = largeur * MM - 2 * marge;
  const trait: Content = {
    canvas: [
      {
        type: 'line',
        x1: 0,
        y1: 0,
        x2: utile,
        y2: 0,
        lineWidth: 0.5,
        dash: { length: 2 },
      },
    ],
    margin: [0, 5, 0, 5],
  };
  const deuxColonnes = (lignes: TableCell[][]): Content => ({
    table: { widths: ['*', 'auto'], body: lignes },
    layout: {
      defaultBorder: false,
      paddingLeft: () => 0,
      paddingRight: (i) => (i ? 0 : 4),
      paddingTop: () => 1,
      paddingBottom: () => 1,
    },
  });
  return {
    ...base(m),
    pageSize: { width: largeur * MM, height: 'auto' },
    pageMargins: [marge, 3 * MM, marge, 5 * MM],
    defaultStyle: { fontSize: largeur === 58 ? 7 : 8.5, lineHeight: 1.1 },
    content: [
      {
        alignment: 'center',
        stack: [
          ...(logo
            ? [
                image(logo, [utile * 0.6, 45], {
                  alignment: 'center',
                  margin: [0, 0, 0, 4],
                }),
              ]
            : []),
          { text: e.nom, bold: true, fontSize: largeur === 58 ? 9 : 11 },
          ...coordonnees(e),
        ],
      },
      trait,
      ...(m.tampon
        ? [{ text: m.tampon, bold: true, alignment: 'center' as const }]
        : []),
      { text: `${m.titre} ${m.numero}`, bold: true },
      dateHeure(m.date),
      ...m.infos.map(([cle, valeur]) => `${cle} : ${valeur}`),
      ...(m.client
        ? [`Client : ${presents(m.client.nom, m.client.telephone).join(' — ')}`]
        : []),
      trait,
      ...(m.lignes
        ? [
            deuxColonnes(
              m.lignes.map((l): TableCell[] => [
                {
                  stack: [
                    l.designation,
                    {
                      text: presents(
                        l.prixUnitaire
                          ? `${l.quantite} × ${l.prixUnitaire}`
                          : undefined,
                        l.remise && `remise ${l.remise}`,
                      ).join(', '),
                    },
                  ],
                },
                { text: l.total ?? l.quantite, alignment: 'right' },
              ]),
            ),
            trait,
          ]
        : []),
      ...(m.totaux.length ? [deuxColonnes(m.totaux.map(ligneTotal))] : []),
      ...bas(m, 6),
      ...(m.signature ? ['\n', 'Reçu par :', '\n\n'] : []),
      ...(e.piedDePage
        ? [
            trait,
            { text: e.piedDePage, alignment: 'center' as const, fontSize: 7 },
          ]
        : []),
    ],
  };
}

/** Sans couleur sur un ticket : une imprimante thermique rend mal le gris. */
const bas = (m: Modele, marge: number, color?: string): Content[] => [
  ...m.notes.map((text): Content => ({
    text,
    margin: [0, marge, 0, 0],
    color,
  })),
  ...(m.avecCoordonnees && m.emetteur.coordonneesPaiement
    ? [
        {
          margin: [0, marge, 0, 0] as [number, number, number, number],
          stack: [
            { text: 'Pour régler', bold: true },
            m.emetteur.coordonneesPaiement,
          ],
        },
      ]
    : []),
];
