<h1 align="center">Sound Drive</h1>

<p align="center">
  <b>Virtueller Motorsound für BMW mit iDrive 7 (MGU) – über die eigenen Lautsprecher, gesteuert von
  echter Drehzahl und Last.</b><br>
  Entwickelt und im Alltag gefahren in einem BMW 220d (G42). Installierbar über den MGU Store.
</p>

<p align="center">
  <img alt="iDrive 7" src="https://img.shields.io/badge/BMW-iDrive%207%20MGU-e4002b?style=for-the-badge">
  <img alt="Ton im Auto" src="https://img.shields.io/badge/Ton%20im%20Auto-best%C3%A4tigt-2ea44f?style=for-the-badge">
  <img alt="MGU Store" src="https://img.shields.io/badge/Installation-MGU%20Store-1c6dd0?style=for-the-badge">
  <img alt="Lizenz MIT" src="https://img.shields.io/badge/Lizenz-MIT-8957e5?style=for-the-badge">
</p>

<p align="center">
  <img src="docs/screens/sound_drive.png" alt="Sound Drive: Drehzahl, Status des Tonwegs, Profilwahl und Lautstärke" width="100%">
</p>

> **Hinweis.** Inoffizielles Hobbyprojekt, nicht von der BMW AG unterstützt oder mit ihr verbunden.
> Änderungen am eigenen Head Unit erfolgen auf eigenes Risiko. Lautstärke vernünftig wählen, damit
> Warn- und Umgebungsgeräusche hörbar bleiben.

---

## Was Sound Drive macht

Sound Drive (früher „Iconix Sounds“) erzeugt live einen Motorsound und spielt ihn über die Fahrzeuglautsprecher ab – ähnlich
wie BMWs eigenes „Active Sound Design“, aber mit wählbarem Charakter. Grundlage sind die echten
Fahrzeugdaten: Drehzahl, Motormoment (Last) und Geschwindigkeit. Gibst du Gas, wird der Sound voller;
beim Gleiten bleibt er dezent im Hintergrund, im Schub blubbert er leise aus.

- **Klingt wie im Innenraum, nicht wie ein Synthesizer.** Jeder Zylinder erzeugt pro Zündung einen
  Abgas-Druckimpuls (echte Zündfolge), der durch eine nachgebildete Auspuffanlage läuft: Krümmer,
  Hauptrohr, Schalldämpfer. Dazu kommt Körperschall über Motorlager und Karosserie. Die Karosserie
  dämpft die Höhen – so wie man einen Motor im Auto wirklich hört.
- **Motorordnungen wie bei BMWs Active Sound Design:** Über den Impulsen liegen die typischen Ordnungen des Motors,
  fest an die Kurbelwelle gekoppelt (beim Reihensechser die 3. als Grundton, dazu 6., 4,5. und 9.; beim V8 die 4. mit
  dem Blubbern der 2. und der Halbordnungen). Unter Last werden die oberen und halben Ordnungen kräftiger. Dazu kommt
  eine leichte Rauigkeit, die mit jeder Zündung anschwillt. Einstellbar unter „Klang anpassen“ (Aus, 50 %, Profil, 150 %).
- **Schalteffekt:** Schaltet die Automatik unter Last hoch, bricht der Sound für rund 0,1 Sekunden ein (wie eine
  Zündunterbrechung) und kommt weich zurück. Dafür liest die App den Gang (abschaltbar; ohne Gangsignal kein Effekt).
- **Keine schrillen Töne, keine Knackser, kein Rauschen.** Kein Pfeifen, keine Patscher, kein
  Ansaugrauschen, kein Zischen. Prüfwerkzeuge im Repository messen das automatisch.
- **Laut, wo ein Motor laut ist:** Eine Pegelkarte wie bei BMWs Active Sound Design gibt die Lautstärke aus Drehzahl,
  Last und Schub vor. Leerlauf und Rollen sind leise, Teillast zurückhaltend, Vollgas oben deutlich lauter (rund 3–5 dB
  über Teillast, je nach Profil), Schub leiser als Last. Bis 1.1.3 machte ein Kompressor Teillast und Vollgas fast gleich laut.
- **Sauber auch bei Vollgas und voll aufgedreht:** Ein Begrenzer mit 3 ms Vorschau regelt vor jeder Spitze weich herunter,
  statt Wellen abzuschneiden (Decke −1 dBFS). Den Ausgleich des Lautstärkeknopfs nach oben macht die Klangberechnung vor
  diesem Begrenzer, nicht mehr der Player (der regelte in kurzen Stücken und verzerrte dabei). Der **Boxenschutz** begrenzt
  den Tiefton für sich (Weiche bei 140 Hz). Auf dem Overlay-Weg (mono) gilt ein Mittenschutz: Der Kanal spielt hörbar über
  den kleinen Lautsprecher unter dem Display, dort wird der Bass bis 260 Hz früher begrenzt.
- **Folgt dem Fahrmodus:** In Eco Pro dezent und dumpfer, in Comfort normal, in Sport lauter, offener und
  bellender, in Sport+ noch etwas mehr. Der Wechsel geht weich über etwa eine Sekunde.
- **Lauter bei hohem Tempo:** ab 50 km/h steigt der Sound sanft an, bei 130 km/h um +2, +4 oder +6 dB (einstellbar),
  damit er gegen Wind- und Abrollgeräusche ankommt.
- **Startsound:** Beim Motorstart dreht der Starter kurz durch, der Motor springt an, dreht hoch und fällt auf
  Leerlauf – passend zum gewählten Profil (abschaltbar).
- **Startet von selbst** mit dem Auto und läuft im Hintergrund – die App muss nicht geöffnet werden. Wann, bestimmt das
  Head Unit (nach einem Kaltstart rund 55 Sekunden nach dem Einschalten); die Audio-Diagnose zeigt die Zeiten. Schont das Head Unit
  (Klangberechnung direkt in 24 kHz, wenige Millisekunden Rechenzeit pro Sekunde Ton).

### Die Profile

| Profil | Charakter |
|---|---|
| **Power Four** (Standard) | Kräftiger Vierzylinder, auf das schmale Drehzahlband eines Diesels abgestimmt: oben satt statt dünn. |
| **Supra** | Reihensechser im Supra-Stil: seidig und rauchig, dreht frei hoch. |
| **Flat Four** | Vierzylinder-Boxer: Ungleich lange Krümmer je Seite geben das bekannte Grummeln. |
| **Flat Six** | Sechszylinder-Boxer: kehlig und sonor, dreht frei hoch. |
| **Rally Five** | Fünfzylinder: Die ungerade Zündfolge gibt das typische Trällern, rau und kehlig. |
| **Muscle V8** | Cross-Plane-V8 mit dem typischen ungleichmäßigen Blubbern. |
| **Track V10** | Voller, dichter Zehnzylinder. |
| **Grand V12** | Seidig und mächtig, singt oben heraus. |

Street Four und Sport Four sind seit Version 1.0.6 im neuen Power Four aufgegangen (eine gespeicherte Auswahl wird
umgestellt).

**Hörproben** (so, wie sie im Auto ankommen: 24 kHz mono; Leerlauf, Vollgas bis 4800 U/min, Schub,
Konstantfahrt, Teillast):
[Power Four](docs/audio/sounddrive_power_four.wav) ·
[Supra](docs/audio/sounddrive_supra.wav) ·
[Flat Four](docs/audio/sounddrive_flat_four.wav) ·
[Flat Six](docs/audio/sounddrive_flat_six.wav) ·
[Rally Five](docs/audio/sounddrive_turbo5.wav) ·
[Grand V12](docs/audio/sounddrive_v12.wav)

### Bedienung und Einstellungen

- Profil und Lautstärke per Antippen wählen (den Lautstärke-Regler auch antippen oder ziehen) – große Knöpfe, zwei je Reihe, gut während der Fahrt zu treffen; der
  iDrive-Knopf und die Lautstärkeregelung des Autos bleiben unangetastet
- Lautstärke 0–100 % (ab etwa 67 % verdichtet der Begrenzer: lauter, aber nicht verzerrt), **Ausprägung** (wie stark der Klang mit der Last aufmacht), Sport-Boost, stumm im Stand
- **Sound folgt dem Fahrmodus** (abschaltbar); die Seite nutzt die ganze Breite (**Schmale Ansicht** lässt Platz für
  das Seitenfenster der geteilten Ansicht). Reiter **Sound** im Kopf führt aus den Einstellungen zurück
- **Lautstärkeknopf:** Läuft Musik über **CarPlay** (oder Android Auto), mischt Sound Drive den Motorsound direkt in die
  Musik: Die Musik wird nicht abgesenkt, nichts pausiert, der Knopf gehört der Musik. Ohne solche Musik
  (Pause, Radio, Bluetooth) nimmt die App den Overlay-Weg. Den behandelt das Auto wie eine Durchsage: Es senkt die Musik ab
  und gibt ihm den Knopf. Darum tritt der Motorsound dort beim Drehen kurz zur Seite (abschaltbar) und kommt 2–4 Sekunden
  nach dem letzten Drehen zurück. Wer das bei Radio nicht möchte: **Motorsound bei Radio, Bluetooth und USB** ausschalten –
  dann bleibt er dort still, und Radio und Knopf verhalten sich wie ohne die App.
- **Motorsound unabhängig vom Lautstärkeknopf** (Standard: Normal): Die App liest die Lautstärke des Autos mit und regelt
  den Motorsound sofort gegenläufig – er bleibt beim Drehen gleich laut, eingestellt wird er nur mit dem Regler in der App.
- **Lautstärke abgleichen:** Wie viel lauter eine Stufe am Knopf macht, ist nicht überall gleich. Im Stand, Musik an, in den
  Einstellungen einschalten: Ein gleichmäßiger Motorton läuft, und auf der Sound-Seite stellen **+** und **−** ihn bei der
  jetzigen Auto-Lautstärke nach. Einmal bei normaler Lautstärke beginnen, dann leiser und lauter drehen und jeweils
  nachstellen, bis der Motor gleich laut klingt. Dazwischen rechnet die App, der Abgleich bleibt gespeichert. Beim Losfahren
  schaltet er sich ab. Grenze: Bei sehr leiser Musik lässt sich der Motorsound nicht beliebig anheben, denn beide laufen
  durch denselben Verstärkereingang.
- **Bei Telefon/Ansagen leiser:** Telefonate, Sprachassistent, Parkpiepser und Warngongs senken den Motorsound um
  etwa 12 dB ab; Navigationsansagen bewusst nicht
- **Klang anpassen:** Bass (Dröhnen) ±6 dB, Auspuff-Bellen 50–150 % (wie weit Schalldämpfer und Innenraum
  öffnen) und Motorordnungen (Aus bis 150 %) – für jedes Profil
- **Motor anpassen:** Leerlauf- und Abregeldrehzahl sowie maximales Drehmoment des eigenen Motors – der Sound
  bildet das echte Drehzahlband auf das Profil ab
- **Experten:** Tonweg und Lastquelle (zum Ausprobieren in anderen Autos)
- **Lautsprecher und Klappern:** **Boxenschutz** Normal (Standard), Stark oder Aus. Klappert eine Verkleidung am Display,
  im Stand die **Resonanz-Suche** starten: Ein leiser Sinus gleitet in 24 Sekunden von 40 auf 400 Hz (−18 dBFS), die
  Statuszeile zeigt die Frequenz. Wo es klappert, die **Klapperfrequenz** auf den nächsten Wert stellen (63–400 Hz): Ein
  Kerbfilter nimmt dort 10 dB heraus. Klappert es schon beim leisen Sinus, ist die Ursache mechanisch (Filz oder Dämmband
  hilft). Beim Losfahren bricht die Suche ab
- **Testsound:** 9 Sekunden Leerlauf → Vollgas → Schub, auch im Stand
- **BMW-Lautstärkeanzeige:** BMWs eigener Lautstärkebalken läge sonst unter der Seite. Beim Drehen wird genau seine Stelle für
  1,8 Sekunden durchsichtig (abschaltbar); die Seite darum herum bleibt, wie sie ist
- **Audio-Diagnose** in klaren Worten: ein Satz zum Gesamtzustand, darunter sechs Karten (Audio-Dienst, Daten vom Auto,
  Tonweg, Ton, Lautstärke, Start) mit Ampel und Tipp, was zu tun ist. Die Karte „Ton“ zeigt, wenn der Begrenzer stark
  regelt. **Technische Details** zeigt Verbindungen, Quellen,
  Kanäle und Ringpuffer (auch im QR-Log)
- **QR log** in den Einstellungen: das Log als QR-Codes zum Abfotografieren (für ein Issue ohne SSH)

### So kommt der Ton in die Lautsprecher

Store-Apps haben keine Audio-Schnittstelle. Deshalb erzeugt das Tool **Sound Drive Audio** (ein kleiner
Dienst auf dem Head Unit) den Sound und schreibt ihn in einen Audiokanal des BMW-Systems (SmartX). Die
App bittet den BMW-Audiomanager, diesen Kanal mit den Lautsprechern zu verbinden – nur solange Ton
gebraucht wird.

Der **Tonweg** ist in den Einstellungen unter „Experten“ wählbar. Standard ist **Automatisch**:

- **In der Musik:** Solange CarPlay oder Android Auto Musik spielt, addiert der Dienst den Motorsound auf die Musik im
  gemeinsamen Speicher (SmartX-Ringpuffer), kurz bevor das Auto sie abholt. Er öffnet keinen Kanal und braucht keine
  Verbindung. Der Aufbau des Puffers wird vorher streng geprüft; passt etwas nicht, bleibt der Speicher unangetastet und
  es gilt der Overlay-Weg. Wird es zu laut für beides, gibt die Musik kurz bis 2,5 dB nach.
- **Overlay-Mix:** sonst. Der Motorsound liegt als eigener Kanal über der Musik, die weiterläuft, aber abgesenkt wird.

**Immer Overlay-Mix** gibt es zum Vergleich. CarLife-Quellen (pausieren die Musik) und Wege auf andere Senken (MainSink,
zweiter Verstärker-Eingang, im Test abgelehnt) sind nicht mehr dabei. Ton aus dem Head Unit spielt der Verstärker nur mit
angemeldeter Verbindung – darum senkt das Auto Radio, Bluetooth und USB ab, solange der Motorsound läuft.

Die Verbindung im Audiomanager braucht im Auto rund 6 Sekunden, bis sie hörbar ist. Darum baut Sound Drive sie schon
auf, wenn das Auto aufwacht, und hält sie, solange der Motor läuft – so kommt der Ton beim Anlassen sofort. Bis die
Verbindung steht (oder wenn eine CarPlay-Ansage sie kurz übernimmt), bleibt der Sound leise und blendet danach weich
ein, statt abgehackt einzusetzen. Der Player läuft mit Echtzeit-Priorität, damit er auch auf einem ausgelasteten
Head Unit nicht zu spät kommt (sonst knistert es).

Der Overlay-Kanal ist mono. Ein räumlicher Klang (Auspuff hinten, Motor vorne) würde zwei getrennte Kanäle
auf Front- und Hecklautsprecher brauchen; das gibt der Audiomanager bisher nicht her.

---

## Installation

Voraussetzung ist ein iDrive 7 (MGU) mit Root-Zugang und installiertem
[MGU Store](https://github.com/robertnisipeanu/mgu-store).

1. Im MGU Store dieses Repository als Quelle hinzufügen: `Nico1003/sound-drive`
2. **Sound Drive** installieren. Das Tool **Sound Drive Audio** kommt als Abhängigkeit automatisch mit.
   (Wer „Iconix Sounds“ schon hat, bekommt den neuen Namen einfach als Update.)
3. App öffnen, **Testsound** drücken – fertig. Updates kommen über den Store.

Klappt es nicht auf Anhieb: In der Statuszeile sollte „In der CarPlay-Musik“ oder „Overlay-Mix: verbunden“ stehen. Wenn nicht,
**Audio-Diagnose** öffnen, ein Foto machen, den nächsten **Tonweg** probieren und gern ein
[Issue](https://github.com/Nico1003/sound-drive/issues) mit dem Foto anlegen.

| Komponente | Version |
|---|---|
| Sound Drive (App) | 1.2.1 |
| Sound Drive Audio (Tool) | 1.2.1 |

**1.2.0, im Auto noch nicht geprüft** (am PC getestet, auch mit Node 8): wie laut es im Auto zwischen Leerlauf, Teillast und
Vollgas wirklich wird; ob der Mittenschutz auf dem Overlay-Weg zu viel Bass nimmt (sonst Boxenschutz „Aus“); ob die
Resonanz-Suche hörbar ist und der Kerbfilter das Klappern behebt; dass der Ausgleich des Knopfs nach oben jetzt um den
Vorlauf (rund 0,1–0,2 s) später wirkt; wie die Motorordnungen im Innenraum klingen; ob der G42 den Gang
(`statusGearboxDrive` oder `DataPowerTrain2`) schnell genug meldet, damit der Schalteffekt zum Schaltruck passt (der Sound
selbst ist um den Vorlauf verzögert). Die Klangberechnung braucht rund 50 % mehr Rechenzeit (am PC rund 1 %).

---

## Außerdem: Fahrstil-Coach

<p align="center">
  <img src="docs/screens/drive_coach.png" alt="Fahrstil-Coach: Live-Seite mit Wertungsring, Wasserglas, Tipp und Kategorien" width="100%">
</p>

Die zweite App in diesem Repository (Version 1.0.3) bewertet jede Fahrt live und im Rückblick, ähnlich
einem Fahrlehrer auf dem Beifahrersitz:

- **Wertung von 0 bis 100** aus sieben Kategorien: Vorausschau, Beschleunigen, Kurven, Ruhe,
  Drehzahl, Motorschonung und Leerlauf
- **Wasserglas,** das mit den echten Längs- und Querkräften schwappt und bei ruppiger Fahrweise
  verschüttet
- **Live-Tipps** (kalter Motor, Drehzahl, Turbo abkühlen lassen), **Verlauf** mit Wochenvergleich,
  **Level und 15 Abzeichen**
- Coach-Modus Eco, Ausgewogen oder Sportlich – „Auto“ folgt dem Fahrerlebnisschalter
- Läuft im Hintergrund und erkennt Fahrtbeginn und -ende selbst

<table>
  <tr>
    <td><img src="docs/screens/drive_coach_trip.png" alt="Fahrstil-Coach: Auswertung der Fahrt"></td>
    <td><img src="docs/screens/drive_coach_history.png" alt="Fahrstil-Coach: Verlauf"></td>
  </tr>
  <tr>
    <td align="center"><sub>Fahrt: Kategorien, Ereignisse, Kennzahlen</sub></td>
    <td align="center"><sub>Verlauf: Wertung der letzten Fahrten</sub></td>
  </tr>
</table>

---

## Außerdem: M Kombi (experimentell)

<p align="center">
  <img src="docs/screens/m_cluster_drive.png" alt="M Kombi: Tacho und Drehzahl im Stil der M-Modelle" width="100%">
</p>

Die dritte App (Version 1.3.0) legt Tacho und Drehzahlmesser im Stil der M-Modelle direkt ins Kombi, genau über
BMWs eigene Bögen eingepasst und im Layout dem G42-Kombi mit M-Skala nachgemessen: sechseckiger Tachobogen bis
330 km/h, Drehzahlbogen mit gelb/rotem Bereich, der sich dem Motor anpasst (Diesel erkannt: bis 6, rot ab 5000 U/min;
Benziner: bis 8, rot ab 7000; einstellbar), dazu ein Emblem oben in der Mitte
(Bild `apps/m_cluster/emblem.png`, austauschbar und abschaltbar). Standardmäßig kommt sie nur im Fahrmodus Sport
Individual (einstellbar: alle Sport-Modi, eigene Auswahl, immer; jeder Modus lässt sich anlernen) und blendet beim Wechsel weich
über, mit einer Startanimation (M-Logo, im Stand dazu ein Zeigerausschlag); am Schaltpunkt blinkt das Drehzahlband rot. Der Bildschirm im Head Unit zeigt Status,
Fahrmodus, Auswahl der Fahrmodi und Drehzahlskala. Alles andere
bleibt durchsichtig: Digitaltempo, Gang, Tank, Öl, Reichweite und Uhrzeit zeigt BMW selbst. Die Zeiger laufen
flüssig, weil der Renderer des Kombis zwischen den Meldungen des Autos animiert. BMWs Kontrollleuchten und die Mitte
mit Check-Control bleiben immer frei, Check-Control-Meldungen erscheinen dort, während die M-Anzeige stehen bleibt (wahlweise
tritt die App dabei ganz zurück). Braucht das
Store-Werkzeug **Cluster-Renderer** (ab 0.8.19, separat im Store installieren), nur iDrive 7. **Im Auto erst
teilweise getestet** – Details, Grenzen und was offen ist:
[docs/m_cluster.md](docs/m_cluster.md).

---

## Außerdem: M Badge (experimentell)

<p align="center">
  <img src="docs/screens/m_badge_anim.png" alt="M Badge: Animation beim Erscheinen" width="100%">
</p>

Die vierte App zeigt nur das M-Badge oben in der Mitte des Kombis, immer, solange das Auto an ist: gleiches Bild wie
das Emblem von M Kombi (`apps/m_badge/badge.png`, austauschbar). Beim Erscheinen baut ein Lichtstreifen es entlang der
M-Streifen auf, danach läuft ein Glanz darüber, wahlweise alle paar Minuten noch einmal. Standardmäßig steht es oben
in BMWs Kartenbereich (wie Waze on Cluster, Nm/kW bleibt sichtbar), wahlweise auf dem ganzen Kombi genau an der Stelle
des M-Kombi-Emblems (dann blendet das Kombi Nm/kW aus). Alles andere bleibt BMWs Anzeige; Kontrollleuchten und
Check-Control bleiben frei. Braucht das Store-Werkzeug **Cluster-Renderer** (ab
0.8.19), nur iDrive 7. **Im Auto noch nicht getestet** – Details: [docs/m_badge.md](docs/m_badge.md).

---

## Für Entwickler

| Pfad | Inhalt |
|---|---|
| `apps/iconix_sounds/` | Sound Drive: `main.js`, `ui.js`, `car_route.js` (Tonweg), `audio_link.js` (zum Dienst), `vehicle_feed.js`, `diagnose.js` |
| `tools/iconix-audiod/` | Audio-Dienst: Klang (`synth.js`, `profiles.js`), Takt (`engine.js`), Ausgabe und Mischen (`alsa_play.py`) |
| `apps/drive_coach/` | Fahrstil-Coach: `coach.js` (Bewertung), `goals.js` (Level, Abzeichen), `main.js` |
| `apps/m_cluster/` | M Kombi: `meas.js`/`geometry.js` (gemessene Form), `art.js`/`view.js` (Zeichnung), `fields.js` + `shader.js` (Kombi-GPU), `cluster.js` (Cluster-Renderer), `main.js` |
| `apps/m_badge/` | M Badge: `badge.js` (Lage, Animation), `kombi.js` (Cluster-Renderer), `ui.js`, `main.js` |
| `kit/runtime/` | Laufzeit des Kits (Bildschirm, Signale, Einstellungen), wird in jede App gepackt |
| `kit/tools/` | `build.py` (baut die App auf dem Head Unit), Tests und Klang-Werkzeuge |
| `mgu-repo.json` | was der MGU Store aus diesem Repository anbietet |

Alles läuft mit Node, ohne Auto:

```bash
node kit/tools/test_quick.js
```

(kurz, unter 15 s; `--full` prüft alles samt Dauertests und braucht einige Minuten)

```bash
node kit/tools/iconix_calibrate.js --wav docs/sounds --rate 24000
```

Dieselben Prüfungen laufen bei jedem Push als GitHub-Action (`.github/workflows/app-tests.yml`).

`test_iconix_route.js` prüft Tonweg, Diagnose, Oberfläche und Klang (keine Höhen, keine Knackser, kaum
Rauschen); `iconix_calibrate.js` misst Pegel und Klangbild je Profil und schreibt Hörproben;
`iconix_orders.js` misst je Profil, Drehzahl und Last die Motorordnungen, Pegel, Crest-Faktor und Bänder (welche Ordnung
führt, wie viel Bass); `iconix_popscan.js` sucht in einer Fahrt mit Schaltvorgängen nach Knacksern; `test_alsa_play.py` prüft den
Python-Player mit einer simulierten Soundkarte; `test_engine_e2e.js` startet den Dienst mit echtem Player-Prozess und
misst die Verzögerung; `test_daemon.js` startet den ganzen Dienst als Prozess und spricht ihn über seinen Socket an
(wie die App); `iconix_soak.js` fährt jedes Profil in jedem Fahrmodus und jeder Lautstärke durch alle
Fahrsituationen (Kaltstart mit Startsound, Schalten, Kickdown, Schub, Telefon, Profil- und Moduswechsel, Stumm,
Datenlücke, Extremwerte, Abwürgen), auch mit den Klang-Reglern in beiden Extremen, und prüft auf NaN, Übersteuern,
Knacken und Stille.

Der Klang folgt dem physikalisch informierten Ansatz von Baldan et al. (2015, „Physically informed car
engine sound synthesis“) und den offenen Projekten
[engine-sound-lab](https://github.com/geoffmyers/engine-sound-lab) und
[ice-engine-simulator](https://github.com/daveruiz/ice-engine-simulator) (Ideen und Größenordnungen,
kein übernommener Code).

Die Apps basieren auf dem Kit aus
[cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps); dieses
Repository enthält nur den Teil, den die Apps brauchen. Doku zum Kit:
[Originalprojekt](https://github.com/cauliflowermossgrape/idrive7-apps#readme) (englisch).

---

## Danksagung

- [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps):
  Kit, Laufzeit und Build
- [Robert Nisipeanu / MGU Store](https://github.com/robertnisipeanu/mgu-store): Store und Renderer
- Der Audiomanager-Weg folgt dem, was Moonride (JustAnotherPU),
  [M850i-amn/idrive7-apps](https://github.com/M850i-amn/idrive7-apps) und
  [loenne007/idrive-enginesound](https://github.com/loenne007/idrive-enginesound) dokumentiert haben; von dort
  stammt auch die Beobachtung, dass der Lautstärkeknopf bei der Haupt-Senke sichtbar ist und das Auto die Quelle wie
  eine Durchsage behandelt (eigene Umsetzung, kein übernommener Code)
- Der Aufbau des SmartX-Ringpuffers ist aus Intels offenem Quelltext abgelesen
  ([intel/AVB-AudioModules](https://github.com/intel/AVB-AudioModules), BSD-3-Clause; eigene Umsetzung); dass CarPlay genau
  diesen Puffer benutzt, hat [NamelsMissing/mgu-apps](https://github.com/NamelsMissing/mgu-apps) beobachtet
- Pegelkarte, Begrenzer mit Vorschau, Boxenschutz mit LR4-Weiche, Mittenschutz, Kerbfilter, Resonanz-Suche,
  Ordnungsschicht mit Ordnungskarten, Rauigkeit, Schalteffekt samt Gangerkennung und das Werkzeug `iconix_orders.js`
  (1.2.0) folgen [TomWrks Sound](https://github.com/pnda420/sounds) 1.4.0 (pnda420, MIT-Lizenz), einem Ableger von
  Sound Drive; Werte und Aufbau übernommen und an diesen Synth angepasst
- Die Eingänge des Verstärkers haben
  [Vizualyse/idrive-apps](https://github.com/Vizualyse/idrive-apps) und [pllanaio/bmw-airplay](https://github.com/pllanaio/bmw-airplay) dokumentiert
  (eigene Umsetzung)

## Lizenz

[MIT](LICENSE), wie das Kit des Originalprojekts.
