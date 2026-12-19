import type { ConfigService } from '@nestjs/config';
import { AddressInfo, createServer } from 'node:net';
import type { Environnement } from '../config/environnement';
import { MessagerieService } from './messagerie.module';

/** Serveur SMTP minimal : accepte tout et garde ce qu'il reçoit. */
function serveurSmtp() {
  let recu = '';
  const serveur = createServer((s) => {
    let corps = false;
    s.write('220 test\r\n');
    s.on('data', (d) => {
      recu += d.toString();
      if (corps) {
        if (!recu.endsWith('\r\n.\r\n')) return;
        corps = false;
        s.write('250 ok\r\n');
      } else if (/^DATA/i.test(d.toString())) {
        corps = true;
        s.write('354 envoyez\r\n');
      } else if (/^QUIT/i.test(d.toString())) s.end('221 fin\r\n');
      else s.write('250 ok\r\n');
    });
  });
  return { serveur, recu: () => recu };
}

describe('MessagerieService', () => {
  it('envoie réellement le message par SMTP', async () => {
    const { serveur, recu } = serveurSmtp();
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    const { port } = serveur.address() as AddressInfo;
    const valeurs: Record<string, string> = {
      SMTP_URL: `smtp://127.0.0.1:${port}`,
      EMAIL_EXPEDITEUR: 'noreply@exemple.sn',
    };
    const config = { get: (cle: string) => valeurs[cle] };
    await new MessagerieService(
      config as unknown as ConfigService<Environnement, true>,
    ).envoyer({ a: 'awa@exemple.sn', sujet: 'Sujet', texte: 'Bonjour' });
    serveur.close();
    expect(recu()).toContain('MAIL FROM:<noreply@exemple.sn>');
    expect(recu()).toContain('RCPT TO:<awa@exemple.sn>');
    expect(recu()).toContain('Bonjour');
  });
});
