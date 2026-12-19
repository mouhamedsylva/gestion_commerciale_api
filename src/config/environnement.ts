export interface Environnement {
  NODE_ENV: string;
  PORT: number;
  DATABASE_URL: string;
  JWT_SECRET: string;
  CORS_ORIGINES: string[];
  PROXYS_DE_CONFIANCE: number;
  /** 32 octets : chiffre les secrets de double authentification. */
  CLE_CHIFFREMENT: Buffer;
  FRONT_URL: string;
  /** Adresse publique de cette API, pour les liens de partage. */
  API_URL: string;
  SMTP_URL: string;
  EMAIL_EXPEDITEUR: string;
}

function entier(brut: Record<string, unknown>, cle: string, defaut: number) {
  const valeur = Number(brut[cle] ?? defaut);
  if (!Number.isInteger(valeur) || valeur < 0) {
    throw new Error(`${cle} doit être un entier positif`);
  }
  return valeur;
}

export function validerEnvironnement(
  brut: Record<string, unknown>,
): Environnement {
  const texte = (cle: string, defaut = '') => {
    const valeur = brut[cle];
    return typeof valeur === 'string' ? valeur : defaut;
  };
  if (!texte('DATABASE_URL')) throw new Error('DATABASE_URL est obligatoire');
  if (texte('JWT_SECRET').length < 32) {
    throw new Error('JWT_SECRET doit contenir au moins 32 caractères');
  }
  const CLE_CHIFFREMENT = Buffer.from(texte('CLE_CHIFFREMENT'), 'base64');
  if (CLE_CHIFFREMENT.length !== 32) {
    throw new Error('CLE_CHIFFREMENT doit contenir 32 octets en base64');
  }
  if (!texte('FRONT_URL')) throw new Error('FRONT_URL est obligatoire');
  const NODE_ENV = texte('NODE_ENV', 'development');
  if (
    NODE_ENV === 'production' &&
    !(texte('SMTP_URL') && texte('EMAIL_EXPEDITEUR') && texte('API_URL'))
  ) {
    throw new Error(
      'SMTP_URL, EMAIL_EXPEDITEUR et API_URL sont obligatoires en production',
    );
  }
  const PORT = entier(brut, 'PORT', 3000);
  return {
    NODE_ENV,
    PORT,
    DATABASE_URL: texte('DATABASE_URL'),
    JWT_SECRET: texte('JWT_SECRET'),
    CORS_ORIGINES: texte('CORS_ORIGINES')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    PROXYS_DE_CONFIANCE: entier(brut, 'PROXYS_DE_CONFIANCE', 0),
    CLE_CHIFFREMENT,
    FRONT_URL: texte('FRONT_URL').replace(/\/+$/, ''),
    API_URL: texte('API_URL', `http://localhost:${PORT}`).replace(/\/+$/, ''),
    SMTP_URL: texte('SMTP_URL'),
    EMAIL_EXPEDITEUR: texte('EMAIL_EXPEDITEUR'),
  };
}
