// three.js liefert der Kern als Laufzeit-Abhängigkeit mit (frontend/package.json "three"), aber ohne Typen –
// @types/three wurde im Kern entfernt. Die 3D-Ansicht nutzt three nur hier, darum genügen lose Deklarationen.
declare module "three"
declare module "three/examples/jsm/loaders/GLTFLoader.js"
declare module "three/examples/jsm/loaders/STLLoader.js"
declare module "three/examples/jsm/libs/meshopt_decoder.module.js"
declare module "three/examples/jsm/controls/OrbitControls.js"
