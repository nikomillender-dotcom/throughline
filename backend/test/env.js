// Import this FIRST (before app.js/config.js) in every test file so the
// backend boots against an isolated in-memory database instead of the dev
// data/throughline.sqlite file. ES module static imports evaluate in source
// order, so as long as this is the first import line in a test file, these
// env vars are set before config.js reads them.
process.env.THROUGHLINE_DB_PATH = ":memory:";
process.env.THROUGHLINE_DATA_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
process.env.THROUGHLINE_ALLOWED_ORIGIN = "http://localhost:5173";
process.env.NODE_ENV = "test";
