'use strict';
// Checks a reservation from the form or the API. Returns { value } or { errors: { field: message } }.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function check(input, { maxPeople = 8, now = new Date() } = {}) {
  const name = String(input.name || '').trim().slice(0, 100);
  const email = String(input.email || '').trim().toLowerCase().slice(0, 200);
  const people = Number(input.people);
  const at = String(input.at || '').trim();            // "2027-01-15T19:30" (the site's local time)
  const note = String(input.note || '').trim().slice(0, 500);
  const errors = {};
  if (!name) errors.name = 'Fill in your name';
  if (!EMAIL.test(email)) errors.email = 'Fill in a valid email address';
  if (!Number.isInteger(people) || people < 1 || people > maxPeople) errors.people = `A table is for 1 to ${maxPeople} people`;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) errors.at = 'Choose a date and time';
  else if (new Date(at) < now) errors.at = 'Choose a time in the future';
  return Object.keys(errors).length ? { errors } : { value: { name, email, people, at, note } };
}

module.exports = { check };
