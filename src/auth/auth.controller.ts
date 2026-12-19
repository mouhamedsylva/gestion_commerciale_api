import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { Connecte, MemeEnLectureSeule, Public } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import type { Environnement } from '../config/environnement';
import {
  Activer2faDto,
  ChangerMotDePasseDto,
  ConnexionDto,
  ConnexionPinDto,
  DefinirPinDto,
  Desactiver2faDto,
  InscriptionDto,
  MotDePasseOublieDto,
  Preparer2faDto,
  ReinitialiserDto,
} from './auth.dto';
import { AuthService } from './auth.service';
import { DeuxFacteursService } from './deux-facteurs.service';
import { ReinitialisationService } from './reinitialisation.service';
import type { Contexte, Jetons } from './sessions.service';
import {
  DUREE_ACCES_S,
  DUREE_SESSION_MS,
  SessionsService,
} from './sessions.service';

const COOKIE = 'rafraichissement';

const LimiteStricte = () =>
  Throttle({
    default: {
      limit: () => Number(process.env.LIMITE_AUTH_PAR_MINUTE ?? 20),
      ttl: 60_000,
    },
  });

const contexte = (req: Request): Contexte => ({
  ip: req.ip ?? null,
  appareil: req.get('user-agent') ?? null,
});

@ApiTags('Authentification')
@ApiBearerAuth()
@MemeEnLectureSeule()
@Controller('auth')
export class AuthController {
  private readonly cookie: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly reinitialisation: ReinitialisationService,
    private readonly deuxFacteurs: DeuxFacteursService,
    config: ConfigService<Environnement, true>,
  ) {
    this.cookie = {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.get('NODE_ENV', { infer: true }) === 'production',
      path: '/api/v1/auth',
    };
  }

  /** Crée une entreprise et son propriétaire, avec 14 jours d'essai. */
  @Post('inscription')
  @Public()
  @LimiteStricte()
  async inscrire(
    @Body() dto: InscriptionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.repondre(res, await this.auth.inscrire(dto, contexte(req)));
  }

  @Post('connexion')
  @HttpCode(200)
  @Public()
  @LimiteStricte()
  async connecter(
    @Body() dto: ConnexionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.repondre(res, await this.auth.connecter(dto, contexte(req)));
  }

  /** Échange le cookie de session contre un nouveau jeton d'accès. */
  @Post('rafraichir')
  @HttpCode(200)
  @Public()
  async rafraichir(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const jeton = (req.cookies as Record<string, unknown>)[COOKIE];
    if (typeof jeton !== 'string') {
      throw new UnauthorizedException('Session expirée, reconnectez-vous');
    }
    return this.repondre(res, await this.sessions.renouveler(jeton));
  }

  /** Changement rapide de caissier sur un appareil déjà connecté. */
  @Post('pin')
  @HttpCode(200)
  @Connecte()
  @LimiteStricte()
  async connecterParPin(
    @ActeurCourant() acteur: Acteur,
    @Body() dto: ConnexionPinDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.repondre(
      res,
      await this.auth.connecterParPin(acteur, dto, contexte(req)),
    );
  }

  @Get('profils-pin')
  @Connecte()
  profilsPin(@ActeurCourant() acteur: Acteur) {
    return this.auth.profilsPin(acteur);
  }

  @Post('deconnexion')
  @HttpCode(204)
  @Connecte()
  async deconnecter(
    @ActeurCourant() acteur: Acteur,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.deconnecter(acteur);
    res.clearCookie(COOKIE, this.cookie);
  }

  @Get('moi')
  @Connecte()
  moi(@ActeurCourant() a: Acteur) {
    return {
      id: a.id,
      nom: a.nom,
      role: a.role,
      permissions: a.permissions,
      deuxFacteurs: a.deuxFacteurs,
      entrepriseId: a.tenantId,
      abonnement: a.abonnement,
    };
  }

  /** Envoie un lien par e-mail. Réponse identique que le compte existe ou non. */
  @Post('mot-de-passe/oublie')
  @HttpCode(202)
  @Public()
  @LimiteStricte()
  motDePasseOublie(@Body() dto: MotDePasseOublieDto, @Req() req: Request) {
    this.reinitialisation.demander(dto.identifiant, req.ip ?? null);
    return {
      message:
        'Si ce compte possède une adresse e-mail, un lien vient d’être envoyé.',
    };
  }

  @Post('mot-de-passe/reinitialiser')
  @HttpCode(204)
  @Public()
  @LimiteStricte()
  async reinitialiser(@Body() dto: ReinitialiserDto, @Req() req: Request) {
    await this.reinitialisation.reinitialiser(
      dto.jeton,
      dto.motDePasse,
      req.ip ?? null,
    );
  }

  /** Étape 1 : renvoie le secret à afficher en QR code (`uri`). */
  @Post('moi/2fa')
  @HttpCode(200)
  @Connecte()
  @LimiteStricte()
  preparer2fa(@ActeurCourant() acteur: Acteur, @Body() dto: Preparer2faDto) {
    return this.deuxFacteurs.preparer(acteur, dto.motDePasseActuel);
  }

  /** Étape 2 : confirme un premier code ; les codes de secours ne sont affichés qu'ici. */
  @Post('moi/2fa/activer')
  @HttpCode(200)
  @Connecte()
  @LimiteStricte()
  activer2fa(@ActeurCourant() acteur: Acteur, @Body() dto: Activer2faDto) {
    return this.deuxFacteurs.activer(acteur, dto.code);
  }

  @Post('moi/2fa/desactiver')
  @HttpCode(204)
  @Connecte()
  @LimiteStricte()
  async desactiver2fa(
    @ActeurCourant() acteur: Acteur,
    @Body() dto: Desactiver2faDto,
  ) {
    await this.deuxFacteurs.desactiver(acteur, dto.motDePasseActuel, dto.code);
  }

  @Put('moi/mot-de-passe')
  @HttpCode(204)
  @Connecte()
  @LimiteStricte()
  async changerMotDePasse(
    @ActeurCourant() acteur: Acteur,
    @Body() dto: ChangerMotDePasseDto,
  ) {
    await this.auth.changerMotDePasse(acteur, dto);
  }

  @Put('moi/pin')
  @HttpCode(204)
  @Connecte()
  @LimiteStricte()
  async definirPin(
    @ActeurCourant() acteur: Acteur,
    @Body() dto: DefinirPinDto,
  ) {
    await this.auth.definirPin(acteur, dto);
  }

  @Get('sessions')
  @Connecte()
  listerSessions(@ActeurCourant() acteur: Acteur) {
    return this.sessions.lister(acteur);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @Connecte()
  async fermerSession(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.auth.fermerSession(acteur, id);
  }

  /** Le jeton long reste dans un cookie que le JavaScript ne peut pas lire. */
  private repondre(res: Response, jetons: Jetons) {
    res.cookie(COOKIE, jetons.rafraichissement, {
      ...this.cookie,
      maxAge: DUREE_SESSION_MS,
    });
    return { jetonAcces: jetons.acces, expireDans: DUREE_ACCES_S };
  }
}
