import {
  ArgumentsHost,
  Catch,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';

const DOUBLONS: Record<string, string> = {
  utilisateurs_email_unique: 'Cette adresse e-mail est déjà utilisée',
  utilisateurs_telephone_unique: 'Ce numéro de téléphone est déjà utilisé',
  roles_nom_unique: 'Un rôle porte déjà ce nom',
  depots_nom_unique: 'Un dépôt porte déjà ce nom',
  categories_nom_unique: 'Une catégorie porte déjà ce nom à cet endroit',
  produits_reference_unique: 'Cette référence est déjà utilisée',
  produits_code_barres_unique: 'Ce code-barres est déjà utilisé',
  unites_produit_code_barres_unique: 'Ce code-barres est déjà utilisé',
  inventaires_en_cours_unique: 'Un inventaire est déjà en cours dans ce dépôt',
  paiements_pk: 'Ce paiement est déjà enregistré',
};

/** Traduit les violations d'unicité attendues en erreurs 409 lisibles. */
@Catch(DrizzleQueryError)
export class ErreursBddFilter extends BaseExceptionFilter {
  catch(exception: DrizzleQueryError, host: ArgumentsHost) {
    super.catch(this.traduire(exception) ?? exception, host);
  }

  private traduire({ cause }: DrizzleQueryError): HttpException | undefined {
    if (!(cause instanceof DatabaseError) || cause.code !== '23505') return;
    const message = DOUBLONS[cause.constraint ?? ''];
    return message ? new ConflictException(message) : undefined;
  }
}
