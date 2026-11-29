// Seed fija de fast-check solo para la mutación: así el score es comparable entre corridas (D038).
// `npm test` no carga este archivo y sigue explorando casos nuevos con seeds al azar.
import fc from "fast-check";

fc.configureGlobal({ seed: 20261129 });
