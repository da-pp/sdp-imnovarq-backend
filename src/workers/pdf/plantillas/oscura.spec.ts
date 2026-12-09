import { plantillaOscura, type PresupuestoParaPdf } from './oscura.js';

// T002 (spec 003, RF-12 y RF-14): la plantilla Oscura recibe solo la vista
// Cliente (sin costos, márgenes ni precios unitarios en obra) y escapa todo.

const obra: PresupuestoParaPdf = {
  numero: 'PRE-2026-0001',
  version: 2,
  emitidoEn: new Date('2026-12-08T15:00:00Z'),
  venceEn: new Date('2026-12-15T15:00:00Z'),
  cliente: 'Ana Paz',
  objeto: 'Reforma integral baño y cocina',
  direccion: 'Av. Siempre Viva 742, CABA',
  tipo: 'OBRA',
  moneda: 'ARS',
  ambientes: [
    {
      nombre: 'Baño',
      items: [
        {
          descripcion: 'Demolición de revestimientos',
          unidad: 'm²',
          cantidad: '12.5',
        },
        {
          descripcion: 'Colocación de porcellanato',
          unidad: 'm²',
          cantidad: '12.5',
          matACargoCliente: true,
        },
      ],
      subtotal: '2500000.00',
    },
  ],
  partidas: [],
  renglones: {
    subtotal: '5370000.00',
    imprevistos: { porcentaje: '7', monto: '373000.00' },
    total: '5743000.00',
  },
  cuotas: [
    { numero: 1, monto: '2871500.00', disparador: 'Al aceptar (seña)' },
    { numero: 2, monto: '2871500.00', disparador: 'Fin de obra' },
  ],
  clausulas: [{ titulo: 'Validez', texto: 'Precios fijos en pesos.' }],
  firma: 'Arq. Elena Innovarq',
};

const encargo: PresupuestoParaPdf = {
  ...obra,
  tipo: 'ENCARGO',
  moneda: 'USD',
  ambientes: [],
  partidas: [
    {
      numero: 1,
      titulo: 'Mueble de cocina',
      vinietas: ['Melamina blanca 18 mm'],
      incluye: ['Instalación'],
      noIncluye: ['Mesada'],
      precio: '1500.50',
    },
  ],
  renglones: { subtotal: '1500.50', total: '1500.50' },
};

// Sin CSS ni datos embebidos: fuentes y logo en base64 contienen cualquier secuencia de letras.
const sinEstilos = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/data:[^"')]+/g, 'data:');

describe('plantillaOscura', () => {
  it('muestra número con versión, cliente, objeto, dirección y vigencia', () => {
    const html = plantillaOscura(obra);
    expect(html).toContain('PRE-2026-0001 v2');
    expect(html).toContain('Ana Paz');
    expect(html).toContain('Reforma integral baño y cocina');
    expect(html).toContain('Av. Siempre Viva 742, CABA');
    expect(html).toContain('15/12/2026');
  });

  it('formatea pesos y dólares al estilo argentino', () => {
    expect(plantillaOscura(obra)).toContain('$ 5.743.000,00');
    expect(plantillaOscura(encargo)).toContain('US$ 1.500,50');
  });

  it('en obra muestra ítems con cantidad y subtotal por ambiente, sin precios unitarios', () => {
    const html = plantillaOscura(obra);
    expect(html).toContain('Demolición de revestimientos');
    expect(html).toContain('12,5 m²');
    expect(html).toContain('$ 2.500.000,00');
    expect(html).toMatch(/materiales a cargo del cliente/i);
    expect(sinEstilos(html)).not.toMatch(/precio unitario|costo|margen/i);
  });

  it('en encargo muestra cada partida con su precio global e Incluye / No incluye', () => {
    const html = plantillaOscura(encargo);
    expect(html).toContain('Mueble de cocina');
    expect(html).toContain('Melamina blanca 18 mm');
    expect(html).toContain('Incluye');
    expect(html).toContain('No incluye');
    expect(html).toContain('Mesada');
    expect(html).toContain('US$ 1.500,50');
  });

  it('muestra imprevistos y no muestra IVA salvo que venga (D-004)', () => {
    const html = plantillaOscura(obra);
    expect(html).toContain('Imprevistos (7 %)');
    expect(sinEstilos(html)).not.toMatch(/IVA/);
    const conIva = plantillaOscura({
      ...obra,
      renglones: {
        ...obra.renglones,
        iva: { porcentaje: '21', monto: '1.00' },
      },
    });
    expect(conIva).toContain('IVA (21 %)');
  });

  it('incluye plan de cuotas, cláusulas y firma', () => {
    const html = plantillaOscura(obra);
    expect(html).toContain('Al aceptar (seña)');
    expect(html).toContain('$ 2.871.500,00');
    expect(html).toContain('Precios fijos en pesos.');
    expect(html).toContain('Arq. Elena Innovarq');
  });

  it('escapa los textos cargados por usuarios', () => {
    const html = plantillaOscura({
      ...obra,
      objeto: '<script>alert(1)</script>',
      clausulas: [{ titulo: 'x', texto: '<img src=x onerror=alert(1)>' }],
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
  });

  it('trae las fuentes de la marca embebidas y no pide nada a la red', () => {
    const html = plantillaOscura(obra);
    expect(html).toContain("font-family: 'Cormorant Garamond'");
    expect(html).toContain("font-family: 'Inter'");
    expect(html).toContain('data:font/woff2;base64,');
    expect(html).not.toMatch(/(src|href)=["']?https?:/);
  });

  describe('formato actual del estudio (MVP §16.5)', () => {
    it('fondo gris oscuro con texto claro en toda la página', () => {
      const html = plantillaOscura(obra);
      expect(html).toMatch(/html, body \{[^}]*background: #2a2a28/);
      expect(html).toMatch(/html, body \{[^}]*color: #f1ede4/);
    });

    it('título «PRESUPUESTO.» con objeto, cliente, ubicación y fecha larga', () => {
      const html = sinEstilos(plantillaOscura(obra));
      expect(html).toContain('PRESUPUESTO.');
      expect(html).toContain('Martes, 8 de diciembre 2026');
    });

    it('logo arriba a la derecha y al pie de cada página', () => {
      const html = plantillaOscura(obra);
      const logos = html.match(
        /<img class="logo[^"]*" src="data:image\/webp;base64,/g,
      );
      expect(logos).toHaveLength(2);
      expect(html).toContain('class="logo logo-encabezado"');
      // El pie es fijo: Chromium lo repite en cada página del PDF.
      expect(html).toMatch(/\.pie \{[^}]*position: fixed/);
    });

    it('partidas numeradas en negrita y total resaltado', () => {
      const html = sinEstilos(plantillaOscura(encargo));
      expect(html).toMatch(/<strong>1\.<\/strong>/);
      expect(html).toContain('class="total"');
    });
  });

  // T043 (CA-12.1): la firma digitalizada de la Arquitecta.
  describe('firma', () => {
    const PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    it('con imagen, la dibuja sobre el nombre', () => {
      const html = plantillaOscura({ ...obra, firmaImagen: PNG });
      expect(html).toContain(`<img class="firma-imagen" src="${PNG}" alt="">`);
      expect(html).toContain(obra.firma);
    });

    it('sin imagen, o con algo que no es una imagen embebida, solo el nombre', () => {
      expect(plantillaOscura(obra)).not.toContain('<img class="firma-imagen"');
      const raro = plantillaOscura({
        ...obra,
        firmaImagen: 'https://ejemplo.com/firma.png" onerror="x',
      });
      expect(raro).not.toContain('<img class="firma-imagen"');
    });
  });
});
