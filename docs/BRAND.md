# Marca: íconos y logos

Los íconos y logos cortos viven en dos juegos dentro de `public/brand/`:

| Juego | Contenido |
|---|---|
| `new` | Ballesta nueva: favicon, íconos PWA, logos cortos y logotipo completo (`lockup/`). |
| `legacy` | Íconos y logos anteriores. |

Los archivos que lee Next.js y los documentos (`public/icon-*.png`, `public/logo-*-short.png`, `src/app/icon.png`, `src/app/apple-icon.png`, `src/app/favicon.ico`) se quedan en su ruta de siempre. Para cambiar de juego:

```bash
pnpm brand:use new      # arte nuevo
pnpm brand:use legacy   # arte anterior
```

El comando copia el juego elegido a esas rutas. El juego `legacy` no incluye `favicon.ico`, así que se elimina al usarlo.

El nombre dentro de la app es texto en Inter, no una imagen. Las versiones del logotipo completo con tipografía Nunito Sans están en `public/brand/new/lockup/` por si se necesitan en material impreso o redes.
