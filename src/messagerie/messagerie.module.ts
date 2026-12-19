import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';
import type { Environnement } from '../config/environnement';

export interface Message {
  a: string;
  sujet: string;
  texte: string;
  piecesJointes?: { nom: string; contenu: Buffer }[];
}

/** Envoi d'e-mails par n'importe quel fournisseur SMTP. */
@Injectable()
export class MessagerieService {
  private readonly logger = new Logger('Messagerie');
  private readonly transport?: Transporter;
  private readonly expediteur: string;

  constructor(config: ConfigService<Environnement, true>) {
    const url = config.get('SMTP_URL', { infer: true });
    if (url) this.transport = createTransport(url);
    this.expediteur = config.get('EMAIL_EXPEDITEUR', { infer: true });
  }

  async envoyer({ a, sujet, texte, piecesJointes }: Message) {
    if (!this.transport) {
      // Développement uniquement : SMTP_URL est obligatoire en production.
      this.logger.warn(`E-mail non envoyé (SMTP_URL vide)\n${sujet}\n${texte}`);
      return;
    }
    await this.transport.sendMail({
      from: this.expediteur,
      to: a,
      subject: sujet,
      text: texte,
      attachments: piecesJointes?.map(({ nom, contenu }) => ({
        filename: nom,
        content: contenu,
      })),
    });
  }
}

@Global()
@Module({ providers: [MessagerieService], exports: [MessagerieService] })
export class MessagerieModule {}
