import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Attendance, AttendanceDocument } from './schemas/attendance.schema';
import { MarkAttendanceDto } from './dto/mark-attendance.dto';
import { Student, StudentDocument } from '../students/schemas/student.schema';
import {
  Schedule,
  ScheduleDocument,
} from '../schedule/schemas/schedule.schema';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { Role } from '../roles/roles.enum';
import { AuthenticatedUser } from '../common/types/authenticated-user.type';
import {
  mapAttendanceResponse,
  mapAttendanceResponses,
} from './dto/attendance-response.dto';

@Injectable()
export class AttendanceService {
  constructor(
    @InjectModel(Attendance.name)
    private readonly attendanceModel: Model<AttendanceDocument>,
    @InjectModel(Student.name)
    private readonly studentModel: Model<StudentDocument>,
    @InjectModel(Schedule.name)
    private readonly scheduleModel: Model<ScheduleDocument>,
    @InjectModel(Group.name)
    private readonly groupModel: Model<GroupDocument>,
  ) {}

  private normalizeBranchIds(branchIds?: unknown[]): string[] {
    return [
      ...new Set(
        (branchIds ?? [])
          .filter((branchId) => branchId !== null && branchId !== undefined)
          .map((branchId) => String(branchId).trim())
          .filter((branchId) => branchId.length > 0),
      ),
    ];
  }

  private isSystemWideRole(role?: Role): boolean {
    return role === Role.Owner || role === Role.Extra;
  }

  private isBranchAdminRole(role?: Role): boolean {
    return role === Role.Admin;
  }

  private ensureScopedActorHasBranches(actor: AuthenticatedUser): string[] {
    const branchIds = this.normalizeBranchIds(actor.branchIds);
    if (!this.isSystemWideRole(actor.role) && branchIds.length === 0) {
      throw new ForbiddenException('User has no assigned branch scope');
    }

    return branchIds;
  }

  private normalizeDate(value: string | Date): Date {
    const date = new Date(value);
    date.setUTCHours(0, 0, 0, 0);
    return date;
  }

  private getDayRange(value: string | Date) {
    const start = this.normalizeDate(value);
    const end = new Date(start);
    end.setUTCHours(23, 59, 59, 999);

    return { start, end };
  }

  private async assertActorCanAccessGroup(
    actor: AuthenticatedUser,
    groupId: string,
  ): Promise<void> {
    if (!groupId) {
      throw new BadRequestException('groupId is required');
    }

    const group = await this.groupModel.findById(groupId).lean().exec();
    if (!group) {
      throw new NotFoundException('Group not found');
    }

    if (actor.role === Role.Teacher) {
      if (String(group.teacher) !== actor.userId) {
        throw new ForbiddenException(
          'Teachers can access attendance only for their own group',
        );
      }
      return;
    }

    if (actor.role === Role.Student) {
      return;
    }
  }

  private async assertActorCanAccessStudent(
    actor: AuthenticatedUser,
    userId: string,
    groupId?: string,
  ): Promise<StudentDocument> {
    const student = await this.studentModel.findById(userId).exec();
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    if (student.isActive === false) {
      throw new BadRequestException(
        'Attendance cannot be changed for archived students',
      );
    }

    if (this.isSystemWideRole(actor.role)) {
      return student;
    }

    if (actor.role === Role.Student) {
      if (actor.userId === String(student._id)) {
        return student;
      }

      throw new ForbiddenException(
        'Students can only access their own attendance',
      );
    }

    if (this.isBranchAdminRole(actor.role)) {
      const actorBranches = this.ensureScopedActorHasBranches(actor);
      const studentBranches = this.normalizeBranchIds(student.branchIds);
      if (
        studentBranches.some((branchId) => actorBranches.includes(branchId))
      ) {
        return student;
      }

      throw new NotFoundException('Student not found');
    }

    if (actor.role === Role.Teacher) {
      await this.assertActorCanAccessGroup(actor, groupId ?? '');

      const group = await this.groupModel.findById(groupId).lean().exec();
      if (!group) {
        throw new NotFoundException('Group not found');
      }

      const isAssignedStudent =
        Array.isArray(group.students) &&
        group.students.some(
          (studentId) => String(studentId) === String(student._id),
        );

      if (!isAssignedStudent) {
        throw new ForbiddenException(
          'Teachers can access attendance only for students in their assigned group',
        );
      }

      return student;
    }

    throw new ForbiddenException('No access to attendance');
  }

  private async ensureStudentIsEnrolled(
    schedule: ScheduleDocument,
    userId: string,
    groupId?: string,
  ): Promise<void> {
    const inScheduleStudents =
      Array.isArray(schedule.students) &&
      schedule.students.some((studentId) => String(studentId) === userId);

    if (inScheduleStudents) {
      return;
    }

    const targetGroupId = groupId ? String(groupId) : undefined;
    if (!targetGroupId && !schedule.group) {
      throw new BadRequestException('Student is not assigned to this schedule');
    }

    const resolvedGroupId =
      targetGroupId ?? (schedule.group ? String(schedule.group) : undefined);
    if (!resolvedGroupId) {
      throw new BadRequestException('Student is not assigned to this schedule');
    }

    if (schedule.group && String(schedule.group) !== resolvedGroupId) {
      throw new BadRequestException(
        'Student is not assigned to the selected group',
      );
    }

    const group = await this.groupModel.findById(resolvedGroupId).lean().exec();
    const inGroup =
      Array.isArray(group?.students) &&
      group.students.some((studentId) => String(studentId) === userId);

    if (!inGroup) {
      throw new BadRequestException(
        'Student is not enrolled in the scheduled group',
      );
    }
  }

  private async resolveSchedule(
    body: MarkAttendanceDto,
  ): Promise<ScheduleDocument> {
    if (body.scheduleId) {
      const schedule = await this.scheduleModel
        .findById(body.scheduleId)
        .exec();
      if (!schedule) {
        throw new NotFoundException('Schedule not found');
      }

      return schedule;
    }

    const { start, end } = this.getDayRange(body.date);

    const schedules = await this.scheduleModel
      .find({
        date: { $gte: start, $lte: end },
        ...(body.groupId ? { group: new Types.ObjectId(body.groupId) } : {}),
        $or: [
          { students: new Types.ObjectId(body.userId) },
          ...(body.groupId
            ? [{ group: new Types.ObjectId(body.groupId) }]
            : []),
        ],
      })
      .sort({ timeStart: 1 })
      .exec();

    if (schedules.length === 0) {
      throw new BadRequestException(
        'No schedule found for the student on the selected date',
      );
    }

    if (schedules.length > 1) {
      throw new BadRequestException(
        'Multiple lessons found for the selected date, scheduleId is required',
      );
    }

    return schedules[0];
  }

  async getByUser(userId: string, groupId: string) {
    const attendance = await this.attendanceModel
      .find({ student: userId, group: groupId })
      .populate({
        path: 'schedule',
        select: 'date timeStart timeEnd course room teacher group',
      })
      .sort({ date: -1 })
      .exec();
    return mapAttendanceResponses(attendance);
  }

  async getByUserForActor(
    userId: string,
    groupIdOrActor: string | AuthenticatedUser | undefined,
    actor?: AuthenticatedUser,
  ) {
    const resolvedGroupId =
      typeof groupIdOrActor === 'string' ? groupIdOrActor : undefined;
    const resolvedActor =
      typeof groupIdOrActor === 'string' ? actor : (groupIdOrActor ?? actor);

    if (!resolvedGroupId) {
      throw new BadRequestException('groupId is required');
    }

    if (!resolvedActor) {
      throw new BadRequestException('Invalid attendance request');
    }

    await this.assertActorCanAccessGroup(resolvedActor, resolvedGroupId);
    await this.assertActorCanAccessStudent(
      resolvedActor,
      userId,
      resolvedGroupId,
    );
    return this.getByUser(userId, resolvedGroupId);
  }

  async markAttendance(body: MarkAttendanceDto, actor?: AuthenticatedUser) {
    if (!body.userId || !body.date || !body.groupId) {
      throw new BadRequestException('Invalid attendance payload');
    }

    if (!actor) {
      throw new BadRequestException('Invalid attendance request');
    }

    await this.assertActorCanAccessGroup(actor, body.groupId);
    await this.assertActorCanAccessStudent(actor, body.userId, body.groupId);

    const schedule = await this.resolveSchedule(body);
    await this.ensureStudentIsEnrolled(schedule, body.userId, body.groupId);

    if (
      actor.role === Role.Teacher &&
      String(schedule.teacher) !== actor.userId
    ) {
      throw new ForbiddenException(
        'Teachers can mark attendance only for their own schedule',
      );
    }

    const normalizedDate = this.normalizeDate(body.date);
    const attendance = await this.attendanceModel
      .findOneAndUpdate(
        { student: body.userId, group: body.groupId, date: normalizedDate },
        {
          $set: {
            status: body.status,
            date: normalizedDate,
            group: new Types.ObjectId(body.groupId),
            student: new Types.ObjectId(body.userId),
            schedule: schedule._id,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .populate({
        path: 'schedule',
        select: 'date timeStart timeEnd course room teacher group',
      })
      .exec();

    return mapAttendanceResponse(attendance);
  }
}
