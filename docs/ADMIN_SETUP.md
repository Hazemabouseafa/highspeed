# Administrator account setup

Customer registration intentionally cannot select DRIVER or ADMIN roles. Create the first admin once from a trusted shell after the initial database migration:

```sh
HST_ADMIN_PASSWORD='use-a-unique-long-password' pnpm --filter @hst/api exec node scripts/create-admin.mjs 'Company Admin' '+15551234567'
```

Use the company's real phone number. The script refuses to create another admin if one already exists and hashes the password before storing it. Clear the password environment variable after running. Add later administrators through a reviewed, authenticated admin workflow; never expose role assignment in public registration.
