import { BadRequestException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { entreprises, logos } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { etatAbonnement } from './abonnement';
import type { ModifierEntrepriseDto } from './entreprise.dto';
import type { Parametres } from './parametres';
import { PARAMETRES_DEFAUT, PREFIXES } from './parametres';

type Ligne = typeof entreprises.$inferSelect;

/** Les paramètres ajoutés après l'inscription prennent leur valeur par défaut. */
const completer = (e: Ligne): Ligne => ({
  ...e,
  parametres: { ...PARAMETRES_DEFAUT, ...e.parametres },
});

/** Deux documents au même préfixe partageraient une numérotation trouée. */
function exigerPrefixesDistincts(p: Parametres) {
  const tous = [
    p.prefixeFacture,
    p.prefixeDevis,
    p.prefixeRecu,
    p.prefixeAvoir,
    ...Object.values(PREFIXES),
  ];
  if (new Set(tous).size !== tous.length) {
    throw new BadRequestException(
      'Chaque type de document doit avoir son propre préfixe',
    );
  }
}

@Injectable()
export class EntrepriseService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
  ) {}

  lire(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [e] = await this.requete(tx, acteur.tenantId);
      return this.presenter(tx, completer(e));
    });
  }

  modifier(acteur: Acteur, dto: ModifierEntrepriseDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [ligne] = await this.requete(tx, acteur.tenantId).for('update');
      const avant = completer(ligne);
      const { parametres, ...champs } = dto;
      const definis = Object.fromEntries(
        Object.entries(parametres ?? {}).filter(([, v]) => v !== undefined),
      ) as Partial<Parametres>;
      const nouveaux = { ...avant.parametres, ...definis };
      exigerPrefixesDistincts(nouveaux);
      const [apres] = await tx
        .update(entreprises)
        .set({ ...champs, parametres: nouveaux })
        .where(eq(entreprises.id, acteur.tenantId))
        .returning();
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'entreprise',
        entiteId: acteur.tenantId,
        avant,
        apres,
      });
      return this.presenter(tx, apres);
    });
  }

  /** `logo` : empreinte du fichier, à comparer pour savoir s'il a changé. */
  private async presenter(tx: Tx, e: Ligne) {
    const { plan, essaiFinLe, abonnementFinLe, ...vue } = e;
    const [logo] = await tx
      .select({ empreinte: logos.empreinte })
      .from(logos)
      .where(eq(logos.tenantId, e.id));
    return {
      ...vue,
      logo: logo?.empreinte ?? null,
      abonnement: etatAbonnement({ plan, essaiFinLe, abonnementFinLe }),
    };
  }

  private requete(tx: Tx, id: string) {
    return tx.select().from(entreprises).where(eq(entreprises.id, id));
  }
}
