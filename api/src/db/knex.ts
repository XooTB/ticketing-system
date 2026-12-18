import knexLib from 'knex';
import pg from 'pg';
import { config } from '../lib/config.js';
import { knexConfig } from './knexfile.js';

// Return bigint aggregates (SUM/COUNT) as JS numbers. Money stays far below 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

const url = process.env.NODE_ENV === 'test' ? config.testDatabaseUrl : config.databaseUrl;

export const db = knexLib(knexConfig(url));
