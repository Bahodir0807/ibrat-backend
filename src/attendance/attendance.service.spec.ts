import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { Role } from '../roles/roles.enum';

describe('AttendanceService', () => {
  const createService = (groupModel: any = {}) => {
    return new AttendanceService({} as any, {} as any, {} as any, groupModel);
  };

  it('requires groupId for attendance lookup', async () => {
    const service = createService();

    await expect(
      service.getByUserForActor(
        'student-1',
        undefined as any,
        { userId: 'teacher-1', role: Role.Teacher } as any,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('forbids teachers from accessing groups they do not own', async () => {
    const groupModel = {
      findById: jest.fn().mockReturnValue({
        lean: () => ({
          exec: async () => ({ _id: 'group-1', teacher: 'another-teacher' }),
        }),
      }),
    };

    const service = createService(groupModel);

    await expect(
      service.getByUserForActor('student-1', 'group-1', {
        userId: 'teacher-1',
        role: Role.Teacher,
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
