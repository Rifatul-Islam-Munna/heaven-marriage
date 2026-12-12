import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken } from '@nestjs/mongoose';
import { ThrottlerModule } from '@nestjs/throttler';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createConnection, type Connection, type Model } from 'mongoose';
import request from 'supertest';
import { AuthGuard, OptionalAuthGuard } from '../lib/auth.guard';
import { RolesGuard } from '../lib/roles.guard';
import { AllExceptionsFilter } from '../lib/all-exceptions.filter';
import { User, UserSchema } from './entities/user.entity';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { PlatformService } from './platform.service';
import { QuestionConfigService } from '../profile-questions/question-config.service';

describe('Phone unlock HTTP flow with real wallet storage', () => {
  let mongo: MongoMemoryServer, db: Connection, users: Model<any>, app: INestApplication, jwt: JwtService;
  const secret = 'isolated-real-phone-unlock-flow';
  let sequence = 0;
  const profile = (extra: any = {}) => users.create({ name: 'Profile', role: 'user',
    phoneNumber: String(1700000000 + ++sequence).padStart(11, '0'), gender: 'female',
    isPublished: true, isPublishFromAdmin: true, verificationStatus: 'approved', ...extra });
  const access = (member: any) => jwt.sign({ id: String(member._id), role: member.role, authVersion: 0 }, { secret });
  const unlock = (member: any, target: any) => request(app.getHttpServer())
    .post('/user/request-for-number').set('access_token', access(member))
    .send({ userId: String(member._id), requestUserId: String(target._id) });
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri(), { dbName: 'phone_unlock_http_tests' }).asPromise();
    users = db.model(User.name, UserSchema);
    const platform = new PlatformService(db, users, {} as any, {} as any, new QuestionConfigService(db));
    await platform.onModuleInit();
    const context = { platform };
    const service = {
      findOne: (id, actor, role) => UserService.prototype.findOne.call(context, id, actor, role),
      createRequestNumber: (payload, actor) => UserService.prototype.createRequestNumber.call(context, payload, actor),
      getMyRequests: (actor, query) => UserService.prototype.getMyRequests.call(context, actor, query),
    };
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])], controllers: [UserController],
      providers: [
        { provide: UserService, useValue: service }, { provide: getConnectionToken(), useValue: db },
        { provide: ConfigService, useValue: new ConfigService({ ACCESS_TOKEN: secret }) },
        JwtService, AuthGuard, OptionalAuthGuard, RolesGuard,
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init(); jwt = module.get(JwtService);
  }, 120000);
  afterAll(async () => { await app?.close(); await db?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    for (const collection of Object.values(db.collections)) await collection.deleteMany({});
  });

  it('uses three granted credits to reveal three profiles and preserves each unlock after reload', async () => {
    const member = await profile({ isSubscriber: true, isPublished: false, isPublishFromAdmin: false,
      verificationStatus: 'pending', numberOfConnections: 3, connectionGrants: [{
        id: 'premium:wallet-upgrade:existing', quantity: 3, used: 0, status: 'active', source: 'premium',
        createdAt: new Date(), expiresAt: new Date(Date.now() + 86400000),
      }] });
    for (let i = 0; i < 3; i++) {
      const target = await profile({ userId: '00137' + i });
      const locked = await request(app.getHttpServer()).get('/user/get-one-user?id=' + target._id)
        .set('access_token', access(member)).expect(200);
      expect(locked.body.identityUnlocked).toBe(false);
      expect(locked.body.phoneNumber).toBeUndefined();
      const response = await unlock(member, target).expect(201);
      expect(response.body.profile).toMatchObject({ identityUnlocked: true, phoneNumber: target.phoneNumber });
      expect(response.body.userData.numberOfConnections).toBe(2 - i);
      const reloaded = await request(app.getHttpServer()).get('/user/get-one-user?id=' + target.userId)
        .set('access_token', access(member)).expect(200);
      expect(reloaded.body).toMatchObject({ identityUnlocked: true, phoneNumber: target.phoneNumber });
    }
    const fourth = await profile();
    const rejected = await unlock(member, fourth).expect(400);
    expect(rejected.body.message.message).toBe('Not enough connections. Please purchase a package.');
    const history = await request(app.getHttpServer()).get('/user/get-my-request-number')
      .set('access_token', access(member)).expect(200);
    expect(history.body.totalItems).toBe(3);
    expect(history.body.data.every(row => row.requestUserId.identityUnlocked && row.requestUserId.phoneNumber)).toBe(true);
    expect((await users.findById(member._id)).numberOfConnections).toBe(0);
  });

  it('reopens an already unlocked profile at zero credits without another deduction', async () => {
    const member = await profile({ numberOfConnections: 1 }), target = await profile();
    await unlock(member, target).expect(201);
    const repeated = await unlock(member, target).expect(201);
    expect(repeated.body).toMatchObject({ alreadyUnlocked: true, userData: { numberOfConnections: 0 },
      profile: { identityUnlocked: true, phoneNumber: target.phoneNumber } });
    expect((await users.findById(member._id)).connectionUnlocks).toHaveLength(1);
  });

  it('binds the charged wallet to authentication even when another payer ID is submitted', async () => {
    const member = await profile({ numberOfConnections: 1 }), other = await profile({ numberOfConnections: 3 }), target = await profile();
    const response = await request(app.getHttpServer()).post('/user/request-for-number')
      .set('access_token', access(member)).send({ userId: String(other._id), requestUserId: String(target._id) }).expect(201);
    expect(response.body.profile.identityUnlocked).toBe(true);
    expect((await users.findById(member._id)).numberOfConnections).toBe(0);
    expect((await users.findById(other._id)).numberOfConnections).toBe(3);
    const notPurchased = await request(app.getHttpServer()).get('/user/get-one-user?id=' + target._id)
      .set('access_token', access(other)).expect(200);
    expect(notPurchased.body.phoneNumber).toBeUndefined();
  });

  it('rejects an expired session without spending its visible wallet credits', async () => {
    const member = await profile({ numberOfConnections: 3 }), target = await profile();
    const token = jwt.sign({ id: String(member._id), role: 'user', authVersion: 0 }, { secret, expiresIn: -1 });
    await request(app.getHttpServer()).post('/user/request-for-number').set('access_token', token)
      .send({ userId: String(member._id), requestUserId: String(target._id) }).expect(401);
    expect((await users.findById(member._id)).numberOfConnections).toBe(3);
  });

  it('does not charge for a target that has been unpublished', async () => {
    const member = await profile({ numberOfConnections: 3 }), target = await profile({ isPublished: false });
    await unlock(member, target).expect(404);
    expect((await users.findById(member._id)).numberOfConnections).toBe(3);
  });
});
