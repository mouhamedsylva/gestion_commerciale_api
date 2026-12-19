import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../commun/pagination';
import {
  Facultatif,
  Montant,
  Nettoye,
  Quantite,
  QuantiteOuZero,
} from '../commun/validation';

export const NIVEAUX_PRIX = ['detail', 'demi_gros', 'gros'] as const;
export type NiveauPrix = (typeof NIVEAUX_PRIX)[number];

export class UniteDto {
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(40) nom: string;
  /** Nombre d'unités de base : 12 pour un carton de 12 pièces. */
  @Quantite() facteur: number;
  @IsOptional()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  codeBarres?: string | null;
  /** Vide : facteur × prix de l'unité de base. */
  @IsOptional() @Montant() prixVente?: number | null;
}

export class TarifDto {
  @IsIn(NIVEAUX_PRIX) niveau: NiveauPrix;
  /** Quantité à partir de laquelle ce prix s'applique, en unité de base. */
  @Quantite() quantiteMin: number;
  @Montant() prix: number;
}

class ChampsProduitDto {
  @IsOptional()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  codeBarres?: string | null;
  @IsOptional() @IsUUID() categorieId?: string | null;
  @IsOptional()
  @Nettoye()
  @IsString()
  @MaxLength(2000)
  description?: string | null;
  @Facultatif() @Montant() prixAchat?: number;
  /** En points de base ; `null` pour le taux de l'entreprise. */
  @IsOptional() @IsInt() @Min(0) @Max(10000) tvaTaux?: number | null;
  /** `null` pour le seuil de la catégorie ou de l'entreprise. */
  @IsOptional() @QuantiteOuZero() seuilAlerte?: number | null;
  /** Remplace toute la liste. */
  @Facultatif()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique((u: UniteDto) => u.nom)
  @ValidateNested({ each: true })
  @Type(() => UniteDto)
  unites?: UniteDto[];
  /** Remplace toute la liste. */
  @Facultatif()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique((t: TarifDto) => `${t.niveau}:${t.quantiteMin}`)
  @ValidateNested({ each: true })
  @Type(() => TarifDto)
  tarifs?: TarifDto[];
}

export class CreerProduitDto extends ChampsProduitDto {
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(200) nom: string;
  /** Générée si elle est absente. */
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  reference?: string;
  /** Unité de base, dans laquelle le stock est compté. */
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(40) unite: string = 'pièce';
  @Montant() prixVente: number;
}

export class ModifierProduitDto extends ChampsProduitDto {
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  nom?: string;
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  reference?: string;
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  unite?: string;
  @Facultatif() @Montant() prixVente?: number;
  @Facultatif() @IsBoolean() archive?: boolean;
}

const BooleenUrl = () =>
  Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  );

export class FiltreProduitsDto extends PaginationDto {
  /** Mots cherchés dans le nom, la référence et le code-barres. */
  @Facultatif() @IsString() @MaxLength(100) recherche?: string;
  /** Inclut les sous-catégories. */
  @Facultatif() @IsUUID() categorieId?: string;
  @BooleenUrl() @IsBoolean() archives: boolean = false;
  @BooleenUrl() @IsBoolean() sousSeuil: boolean = false;
  /** Ajoute `stockDepot`, la quantité dans ce dépôt. */
  @Facultatif() @IsUUID() depotId?: string;
}

export class ExportDto {
  @IsIn(['xlsx', 'csv']) format: 'xlsx' | 'csv' = 'xlsx';
}

export class ImportDto {
  /** Vérifie le fichier sans rien enregistrer. */
  @BooleenUrl() @IsBoolean() simulation: boolean = false;
  /** Dépôt qui reçoit les quantités ; facultatif s'il n'y en a qu'un. */
  @Facultatif() @IsUUID() depotId?: string;
}
