import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../commun/pagination';
import {
  Facultatif,
  Montant,
  MONTANT_MAX,
  Nettoye,
  Quantite,
} from '../commun/validation';
import { MODES_PAIEMENT } from '../entreprise/parametres';
import type { ModeReglement } from './types';

export const MODES_REGLEMENT = MODES_PAIEMENT.filter(
  (m): m is ModeReglement => m !== 'credit',
);
export const STATUTS_VENTE = [
  'payee',
  'partielle',
  'impayee',
  'annulee',
] as const;
export type StatutVente = (typeof STATUTS_VENTE)[number];

const Jour = () =>
  Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, {
    message: 'Date attendue au format AAAA-MM-JJ',
  });

/** Un pourcentage ou un montant, jamais les deux. */
class RemiseDto {
  /** En points de base : 1000 = 10 %. */
  @Facultatif() @IsInt() @Min(0) @Max(10000) remiseTaux?: number;
  /** En FCFA. */
  @Facultatif() @Montant() remiseMontant?: number;
}

export class LigneVenteDto extends RemiseDto {
  @IsUUID() produitId: string;
  @Quantite() quantite: number;
  /** Conditionnement (« carton ») ; absent pour l'unité de base. */
  @Facultatif() @IsString() @MaxLength(40) unite?: string;
}

/** Les prix viennent toujours du serveur. */
export class PanierDto extends RemiseDto {
  /** Absent : client de passage. */
  @IsOptional() @IsUUID() clientId?: string | null;
  /** Nom à imprimer pour un client de passage. */
  @IsOptional() @Nettoye() @IsString() @MaxLength(120) clientNom?:
    string | null;
  /** Absent : l'unique dépôt actif. */
  @Facultatif() @IsUUID() depotId?: string;
  @IsOptional() @Nettoye() @IsString() @MaxLength(500) note?: string | null;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => LigneVenteDto)
  lignes: LigneVenteDto[];
}

export class ReglementDto {
  @IsIn(MODES_REGLEMENT) mode: ModeReglement;
  @IsInt() @Min(1) @Max(MONTANT_MAX) montant: number;
  /** Espèces remises par le client ; la monnaie à rendre s'en déduit. */
  @Facultatif() @Montant() recu?: number;
  /** Numéro de transaction, de chèque ou de virement. */
  @IsOptional() @Nettoye() @IsString() @MaxLength(80) reference?: string | null;
}

/** Choisi par l'appareil : renvoyer la même demande ne la répète pas. */
const IdClient = () => IsUUID();

export class VenteDto extends PanierDto {
  @Facultatif() @IdClient() id?: string;
  /** Plusieurs lignes pour un paiement mixte. Vide pour une vente à crédit. */
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ReglementDto)
  paiements: ReglementDto[];
  /** Confirme que la part non payée est à crédit. */
  @Facultatif() @IsBoolean() credit?: boolean;
  /** Absent : délai de crédit de l'entreprise. */
  @Facultatif() @Jour() echeanceLe?: string;
  /** Total affiché au client : la vente est refusée si un prix a changé. */
  @Facultatif() @Montant() totalAttendu?: number;
}

export class VendreDevisDto {
  @Facultatif() @IdClient() id?: string;
  /** Client à facturer si le devis n'en a pas. */
  @Facultatif() @IsUUID() clientId?: string;
  @Facultatif() @IsUUID() depotId?: string;
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ReglementDto)
  paiements: ReglementDto[];
  @Facultatif() @IsBoolean() credit?: boolean;
  @Facultatif() @Jour() echeanceLe?: string;
}

export class EncaisserDto extends ReglementDto {
  @Facultatif() @IdClient() id?: string;
  /** Caisse qui reçoit l'argent ; absent : celle de la vente. */
  @Facultatif() @IsUUID() depotId?: string;
}

export class LigneAvoirDto {
  /** Position de la ligne dans la vente. */
  @IsInt() @Min(1) @Max(200) position: number;
  @Quantite() quantite: number;
  /** `false` pour une marchandise abîmée : elle ne revient pas en stock. */
  @Facultatif() @IsBoolean() reintegrer?: boolean;
}

export class AvoirDto {
  @Facultatif() @IdClient() id?: string;
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(300) motif: string;
  /** Absent : annule tout ce qui n'a pas encore été retourné. */
  @Facultatif()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ArrayUnique((l: LigneAvoirDto) => l?.position)
  @ValidateNested({ each: true })
  @Type(() => LigneAvoirDto)
  lignes?: LigneAvoirDto[];
  /** Obligatoire si de l'argent doit être rendu au client. */
  @Facultatif() @IsIn(MODES_REGLEMENT) modeRemboursement?: ModeReglement;
  /** Dépôt qui reprend la marchandise ; absent : celui de la vente. */
  @Facultatif() @IsUUID() depotId?: string;
}

export class CreerDevisDto extends PanierDto {
  @Facultatif() @IdClient() id?: string;
  /** `commande` : bon de commande du client. */
  @Facultatif() @IsIn(['devis', 'commande']) type?: 'devis' | 'commande';
  /** Dernier jour où le devis peut être transformé en vente. */
  @Facultatif() @Jour() valideJusquau?: string;
}

class PeriodeDto extends PaginationDto {
  /** Début inclus. */
  @Facultatif() @IsISO8601({ strict: true }) du?: string;
  /** Fin exclue. */
  @Facultatif() @IsISO8601({ strict: true }) au?: string;
  /** Numéro ou nom du client. */
  @Facultatif() @IsString() @MaxLength(100) recherche?: string;
  @Facultatif() @IsUUID() clientId?: string;
}

export class FiltreVentesDto extends PeriodeDto {
  @Facultatif() @IsUUID() vendeurId?: string;
  @Facultatif() @IsUUID() depotId?: string;
  /** `credit` : ventes dont il reste une partie à payer. */
  @Facultatif() @IsIn(MODES_PAIEMENT) mode?: (typeof MODES_PAIEMENT)[number];
  @Facultatif() @IsIn(STATUTS_VENTE) statut?: StatutVente;
}

export class FiltreDevisDto extends PeriodeDto {
  @Facultatif() @IsIn(['devis', 'commande']) type?: 'devis' | 'commande';
  @Facultatif()
  @IsIn(['en_cours', 'converti', 'annule'])
  statut?: 'en_cours' | 'converti' | 'annule';
}

export class SuspendrePanierDto extends PanierDto {
  /** Pour le retrouver : « Dame au boubou bleu ». */
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(80) nom: string;
}

export class ComptageDto {
  @IsIn(MODES_REGLEMENT) mode: ModeReglement;
  @Montant() montant: number;
}

export class CloturerDto {
  @Facultatif() @IdClient() id?: string;
  @Facultatif() @IsUUID() depotId?: string;
  /** Espèces déjà en caisse à l'ouverture. */
  @Facultatif() @Montant() fondDeCaisse?: number;
  /** Montants comptés. Les espèces sont obligatoires, fond de caisse compris. */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((c: ComptageDto) => c?.mode)
  @ValidateNested({ each: true })
  @Type(() => ComptageDto)
  comptes: ComptageDto[];
  @IsOptional() @Nettoye() @IsString() @MaxLength(500) note?: string | null;
}

export class CaisseDto {
  @Facultatif() @IsUUID() depotId?: string;
}

export class FiltreCloturesDto extends PaginationDto {
  @Facultatif() @IsUUID() depotId?: string;
}

export class LivrerDto {
  /** Absente : adresse du client. */
  @IsOptional() @Nettoye() @IsString() @MaxLength(300) adresse?: string | null;
}
