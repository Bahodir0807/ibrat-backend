import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { Schedule } from '../../schedule/schemas/schedule.schema';
import { Group } from '../../groups/schemas/group.schema';
import { User } from '../../users/schemas/user.schema';

export type AttendanceDocument = Attendance & Document;

@Schema({ timestamps: true })
export class Attendance {
  @Prop({ type: Types.ObjectId, ref: User.name, required: true })
  student: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: Group.name, required: true })
  group: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: Schedule.name, required: true })
  schedule: Types.ObjectId;

  @Prop({ required: true })
  date: Date;

  @Prop({ required: true, enum: ['PRESENT', 'ABSENT', 'TRIAL'] })
  status: 'PRESENT' | 'ABSENT' | 'TRIAL';
}

export const AttendanceSchema = SchemaFactory.createForClass(Attendance);
AttendanceSchema.index({ group: 1, student: 1, date: 1 }, { unique: true });
AttendanceSchema.index({ student: 1, date: -1 });
AttendanceSchema.index({ group: 1, date: -1 });
AttendanceSchema.index({ schedule: 1 });
AttendanceSchema.index({ status: 1 });
