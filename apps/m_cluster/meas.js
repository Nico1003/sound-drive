'use strict';
/**
 * M Kombi – Messwerte aus dem Referenzfoto (Nachtaufnahme des X6-M-Kombis, 1920 px breit; Panel-y = Foto-y - 330).
 * Gemessen per Pixelanalyse im Browser (Helligkeit, Strahlen vom Mittelpunkt, Zeilen- und Spaltenschnitte), nicht von
 * Hand geschätzt. Hier stehen nur Zahlen; geometry.js baut daraus die Formen. Nichts davon ist ein Bild.
 *
 * Koordinaten: "Zeichenkoordinaten" des Fotos, links direkt, rechts "gespiegelt" (x_m = 2 * 1020 - x), damit beide
 * Seiten mit demselben Mittelpunkt C = (650, 370) gerechnet werden. Ins Kombi kommen sie über geometry.place: BMWs
 * Bögen sind dort 16 % größer und spiegelgleich zur Displaymitte (vermessen im Auto).
 *
 * Teilstriche (KNOTS) und Lage der Skalenziffern (LABELS) stammen aus einem Foto des originalen G42-Kombis mit M-Skala
 * (gleiches Kombi wie im 220d): das Foto über eine Homographie auf unsere Kontur gelegt (Rest im Mittel 1,1 px über
 * gut 100 Punkte des Rings), dann die großen Striche an ihrer Kerbe und die Ziffern als Helligkeitsfelder vermessen.
 * Die Kontur selbst passte dort ohne Änderung; die Striche weichen bis 3°, die Ziffern bis 12 px ab (im G42 etwas
 * tiefer und mit den Strichen weiter zu den Enden der Skala).
 */

// Außenlinie der Kontur (Mitte der Linie), Abstand von C je Grad ab 58° (mathematisch, 0 = rechts, 90 = oben)
const RC_TOP = {
    L: [301.3, 302.5, 302.5, 298.5, 295.5, 291.8, 289.3, 285.8, 283.5, 281.3, 278.3, 276.3, 273.5, 271.8, 269.3, 267.8, 266.3, 264, 262.8, 260.8,
        259.8, 258.8, 257, 256, 254.5, 253.8, 252.5, 252, 251.5, 250.3, 250, 249, 249, 248, 248, 247.5, 247.3, 247, 247, 247,
        247, 247, 247.3, 247.3, 247.5, 247.8, 248, 248.5, 249, 249.5, 250, 250.8, 251.3, 252.5, 253.3, 254.3, 255, 256, 257.3, 259,
        259.5, 260.8, 262.3, 263.8, 265, 266, 267.3, 268.5, 269.5, 270.5, 271.5, 272.8, 274, 274.8, 275.8, 276.8, 278, 278.8, 279.8, 281.3,
        282.5, 283.5, 285, 286.8, 288, 289.8, 291.5, 293, 295, 297, 298.5, 301, 302.5, 304.8, 307, 309.3, 311.5, 314.3, 316.5, 319.3,
        321.5, 324.5, 327.3, 330, 332.5, 335.8, 338.3, 341.5, 344.3, 348, 350.8, 353.5, 356.5, 359, 361.5, 362.8, 365, 366.3, 367, 367.8,
        368.3, 368, 368, 368, 367.3, 365.5, 364.8, 363.3, 362, 360.8, 359, 357.5, 356.5, 354.5, 353.8, 352, 350.8, 349.8, 348.5, 347.3,
        346.3, 345.5, 344.8, 343.8, 343, 342.3, 341.5, 341, 340.8, 340, 339.8, 339.5, 339.3, 338.8, 338.5, 338.3, 337.8, 337.5, 337.3, 336.8,
        336.3, 336.3, 336, 335.5, 335.3, 335, 334.8, 334.3, 334],
    R: [301.5, 301.5, 301.5, 298.5, 294.5, 291.8, 288.3, 285.8, 282.5, 280.3, 277.3, 275.3, 273.5, 270.8, 269.3, 266.8, 265.3, 263, 261.8, 260.8,
        258.8, 257.8, 256.8, 255.3, 254.5, 253, 252.3, 251.8, 250.5, 250.3, 249.3, 249, 248, 248, 247.3, 247.3, 246.8, 246.8, 246.3, 246.3,
        246.3, 246.5, 246.5, 246.5, 247, 247.3, 247.5, 247.8, 248.3, 249, 249.5, 250.5, 251, 251.8, 252.5, 253.5, 255, 256, 257, 258.3,
        259.5, 260.8, 262, 263.5, 264.5, 266, 267.3, 268.5, 269.5, 270.8, 272, 273.3, 274.3, 275.5, 276.5, 277.5, 278.5, 280, 280.8, 282,
        283.3, 285, 286.3, 287.8, 289.3, 291, 292.8, 294.8, 296.8, 298.5, 300.5, 302.5, 304.8, 306.8, 309, 311.5, 313.8, 316.5, 319, 321.5,
        324.5, 327.3, 330, 333, 336, 338.8, 342.3, 345.3, 348.3, 352, 355, 358.5, 361.5, 363, 366.5, 367.3, 368.8, 371.8, 369.5, 371,
        371.8, 372.3, 374, 372.3, 373.5, 373.8, 373, 371.5, 370, 368.8, 367.5, 366, 364.5, 363.5, 362, 360.3, 359.5, 359],
};
// Außenlinie unten links / unten rechts je Zeile: [y, x_m]
const RC_ROWS = {
    L: [[440, 302.5], [448, 306], [456, 310], [464, 314], [472, 318], [480, 322], [488, 326.5], [496, 331], [504, 335], [512, 339.5],
        [520, 344.5], [528, 349], [536, 354], [544, 359.5], [552, 365], [560, 371], [568, 377], [576, 383.5], [584, 391], [592, 398.5],
        [600, 406.5], [608, 415.5], [616, 427], [622, 446], [624.5, 458], [626, 470]],
    R: [[448, 297], [456, 301], [464, 305], [472, 309], [480, 313], [488, 317.5], [496, 322], [504, 326], [512, 331], [520, 335.5],
        [528, 340], [536, 345], [544, 350], [552, 355.5], [560, 361.5], [568, 367.5], [576, 374.5], [584, 381.5], [592, 388.5], [600, 396.5],
        [608, 405.5], [616, 415.5], [624, 432.5], [627, 448], [628, 462]],
};
// Unterkante (Mitte der Außenlinie) und Innenlinie
const BOTTOM = { L: 626.5, R: 628.5 };
const RIM_GAP = 5.5;                       // Abstand Außen- zu Innenlinie
// Stufe zur Mitte (links; rechts gespiegelt): von der Unterkante schräg hoch auf STEP_Y, dann bis STEP_END
const STEP = { x0: 803, x1: 832, y: 602, end: 890 };

// BMWs eigene Seitenfläche im Instrument (grau in Sport, grau-orange in Comfort): ihre schräge Kante zur Mitte, von oben
// über die Spitze nach unten (gespiegelte Koordinaten; links und rechts gleich, auf 3 px). Vermessen aus Fotos im Auto
// (Dezember 2026, Homographie über die Skalenziffern, Rest unter 2 px). Die App deckt die Fläche mit einer eigenen ab.
const PANEL_EDGE = [[657.5, 206], [608, 280], [570, 330], [552, 364], [552, 389], [559, 428], [578, 477], [603, 526], [617, 547]];

// Lage der großen Teilstriche (Kerbe an der Innenlinie), Winkel um C: Tempo 0..330 je 30, Drehzahl 0..8 (G42)
const KNOTS = {
    speed: [243.2, 227, 210.7, 193.8, 178.8, 165.6, 150.8, 133.8, 114.8, 93.7, 73.2, 58.2],
    rpm: [243.2, 222.4, 200.2, 179.4, 161.2, 138.4, 110.6, 80.9, 58.2],
};
// Teilstriche und Zeiger zeigen alle auf diesen Punkt (gespiegelte Koordinaten), nicht auf C
const PIVOT = [974, 370];

// Mitten der Skalenziffern (Zeichenkoordinaten, rechts ungespiegelt) und ihre Höhe (G42; die Drehzahl-0 zeigt das
// Foto nicht, BMW schreibt bei stehendem Motor "OFF" dorthin: um dieselbe Strecke versetzt wie die Tempo-0)
const LABELS = {
    speed: { h: 21, at: { 0: [584.9, 568.5], 30: [497.3, 568.3], 60: [442.1, 509.4], 90: [397.1, 435.4], 120: [369.4, 362.9],
        150: [409.5, 295.5], 180: [469.2, 244.4], 210: [523.5, 203.4], 240: [591.7, 182.5], 270: [667.3, 169.3], 300: [741.8, 163.9],
        330: [815.2, 159.5] } },
    rpm: { h: 30, at: { 0: [1467.1, 571.5], 1: [1564.2, 556.9], 2: [1629.3, 464.5], 3: [1666.9, 366.9], 4: [1620.3, 285.8],
        5: [1538.1, 223], 6: [1439.2, 185], 7: [1333.2, 169.5], 8: [1222.8, 161.6] } },
};

// Feste Elemente (Bildschirm)
const POS = {
    unitL: { x: 601, base: 611, size: 26 },                 // "km/h" grau im Tacho (G42)
    unitR: { right: 1481, base: [603, 620], size: 20, lines: ['1/min', 'x1000'] },   // "1/min x1000" grau, zweizeilig unter der 0
};

module.exports = { RC_TOP, RC_ROWS, BOTTOM, RIM_GAP, STEP, PANEL_EDGE, KNOTS, PIVOT, LABELS, POS };
