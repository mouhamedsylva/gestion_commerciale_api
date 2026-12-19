import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { clients } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { decalage } from '../commun/pagination';
import { contientMots } from '../commun/recherche';
import { sansAccents } from '../commun/validation';
import { possede } from '../permissions/catalogue';
import type {
  CreerClientDto,
  FiltreClientsDto,
  ModifierClientDto,
} from './clients.dto';

const VUE = {
  id: clients.id,
  nom: clients.nom,
  telephone: clients.telephone,
  email: clients.email,
  adresse: clients.adresse,
  ninea: clients.ninea,
  rccm: clients.rccm,
  niveau: clients.niveau,
  plafondCredit: clients.plafondCredit,
  solde: clients.solde,
  notes: clients.notes,
  archiveLe: clients.archiveLe,
  creeLe: clients.creeLe,
};

export type Client = Awaited<ReturnType<typeof verrouillerClient>>;

/** Le numéro se cherche aussi sans l'indicatif, comme on le dicte. */
const texteRecherche = (c: {
  nom: string;
  telephone?: string | null;
  email?: string | null;
}) => sansAccents([c.nom, c.telephone, c.email].filter(Boolean).join(' '));

@Injectable()
export class ClientsService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
  ) {}

  lister(acteur: Acteur, f: FiltreClientsDto) {
    const filtre = and(
      f.archives ? isNotNull(clients.archiveLe) : isNull(clients.archiveLe),
      f.debiteurs ? gt(clients.solde, 0) : undefined,
      contientMots(clients.recherche, f.recherche),
    );
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => ({
      total: await tx.$count(clients, filtre),
      lignes: await tx
        .select(VUE)
        .from(clients)
        .where(filtre)
        .orderBy(
          ...(f.debiteurs ? [desc(clients.solde)] : []),
          asc(clients.nom),
          asc(clients.id),
        )
        .limit(f.limite)
        .offset(decalage(f)),
    }));
  }

  lire(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [client] = await tx
        .select(VUE)
        .from(clients)
        .where(eq(clients.id, id));
      if (!client) throw new NotFoundException('Client introuvable');
      return client;
    });
  }

  creer(acteur: Acteur, dto: CreerClientDto) {
    this.exigerConditions(acteur, dto);
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [client] = await tx
        .insert(clients)
        .values({
          ...dto,
          tenantId: acteur.tenantId,
          recherche: texteRecherche(dto),
        })
        .returning(VUE);
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'client',
        entiteId: client.id,
        apres: client,
      });
      return client;
    });
  }

  modifier(
    acteur: Acteur,
    id: string,
    { archive, ...champs }: ModifierClientDto,
  ) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const avant = await verrouillerClient(tx, id);
      if (archive && avant.solde > 0) {
        throw new ConflictException('Ce client doit encore de l’argent');
      }
      const [apres] = await tx
        .update(clients)
        .set({
          ...champs,
          recherche: texteRecherche({
            nom: champs.nom ?? avant.nom,
            telephone:
              champs.telephone === undefined
                ? avant.telephone
                : champs.telephone,
            email: champs.email === undefined ? avant.email : champs.email,
          }),
          archiveLe:
            archive === undefined
              ? avant.archiveLe
              : archive
                ? (avant.archiveLe ?? new Date())
                : null,
        })
        .where(eq(clients.id, id))
        .returning(VUE);
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'client',
        entiteId: id,
        avant,
        apres,
      });
      return apres;
    });
  }

  /** Sinon un vendeur s'ouvrirait le prix de gros en créant un client. */
  private exigerConditions(acteur: Acteur, dto: CreerClientDto) {
    const { niveau = 'detail', plafondCredit = null } = dto;
    if (
      (niveau !== 'detail' || plafondCredit !== null) &&
      !possede(acteur.permissions, 'clients:modifier')
    ) {
      throw new ForbiddenException(
        'Vous ne pouvez pas fixer les conditions d’un client',
      );
    }
  }
}

/**
 * À prendre avant les produits dans toute opération de vente : l'ordre des
 * verrous est le même partout (devis, vente, client, produits, numéros).
 */
export async function verrouillerClient(tx: Tx, id: string) {
  const [client] = await tx
    .select(VUE)
    .from(clients)
    .where(eq(clients.id, id))
    .for('no key update');
  if (!client) throw new NotFoundException('Client introuvable');
  return client;
}

/** Pour une nouvelle vente ou un nouveau devis. */
export async function verrouillerClientActif(tx: Tx, id: string) {
  const client = await verrouillerClient(tx, id);
  if (client.archiveLe) {
    throw new ConflictException(`« ${client.nom} » est archivé`);
  }
  return client;
}
