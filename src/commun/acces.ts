import { SetMetadata } from '@nestjs/common';
import type { Permission } from '../permissions/catalogue';

export const ACCES = 'acces';
export const MEME_EN_LECTURE_SEULE = 'meme_en_lecture_seule';
export type Acces = 'public' | 'connecte' | Permission[];

/** Accessible sans authentification. */
export const Public = () => SetMetadata(ACCES, 'public' satisfies Acces);
/** Accessible à tout utilisateur connecté, quel que soit son rôle. */
export const Connecte = () => SetMetadata(ACCES, 'connecte' satisfies Acces);
/** Écriture permise même si l'abonnement a expiré (compte, déconnexion…). */
export const MemeEnLectureSeule = () =>
  SetMetadata(MEME_EN_LECTURE_SEULE, true);
/** Exige toutes les permissions listées. */
export const Permissions = (...permissions: Permission[]) =>
  SetMetadata(ACCES, permissions satisfies Acces);
